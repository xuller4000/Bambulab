import { Gemini, GeminiError, MediaItem, sizedImageUrl } from "./gemini";
import type { Content } from "./mcp";
import { Env, loadSession } from "./session";

/** Largest picture sent inline to Claude. Anything bigger goes out as a link only. */
const INLINE_MAX_BYTES = 3 * 1024 * 1024;
const INLINE_MAX_ITEMS = 4;
const LINK_TTL_SECONDS = 2 * 60 * 60;
/**
 * After a refused image download the worker stops trying for a while. Google's abuse
 * detection reacts to repeated automated requests, and every retry makes that worse.
 */
const BLOCK_SECONDS = 6 * 60 * 60;
const KV_BLOCK = "media_block";

interface DlEntry {
  kind: MediaItem["kind"];
  url: string;
  imageId?: string;
  downloadUrl?: string;
  ids?: { cid: string; rid: string; rcid: string };
  name: string;
}

export type Ids = { cid: string; rid: string; rcid: string };

function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const LABEL: Record<MediaItem["kind"], string> = { image: "Bild", web_image: "Webbild", video: "Video", audio: "Audio" };
const EXT: Record<MediaItem["kind"], string> = { image: "png", web_image: "jpg", video: "mp4", audio: "mp3" };

async function makeLink(env: Env, origin: string, item: MediaItem, n: number, ids?: Ids): Promise<string> {
  const token = randomToken();
  const entry: DlEntry = {
    kind: item.kind,
    url: item.url,
    imageId: item.imageId,
    downloadUrl: item.downloadUrl,
    ids,
    name: `gemini-${LABEL[item.kind].toLowerCase()}-${n}.${EXT[item.kind]}`,
  };
  await env.GEMINI_KV.put(`dl:${token}`, JSON.stringify(entry), { expirationTtl: LINK_TTL_SECONDS });
  return `${origin}/dl/${token}`;
}

function sniffMime(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function readImage(res: Response): Promise<{ data: string; mimeType: string } | null> {
  const len = Number(res.headers.get("Content-Length") ?? 0);
  if (len > INLINE_MAX_BYTES) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > INLINE_MAX_BYTES) return null;
  const mime = sniffMime(bytes) ?? (res.headers.get("Content-Type") ?? "").split(";")[0].trim();
  if (!mime.startsWith("image/")) return null;
  return { data: toBase64(bytes), mimeType: mime };
}

type Loaded = { data: string; mimeType: string };

/**
 * Loads a picture for inline display with as few requests as possible: the direct download
 * link of a generated image if there is one, otherwise the preview. Returns null if the file
 * is not a usable image or too large; throws if Google refuses.
 */
async function loadInline(g: Gemini, item: MediaItem): Promise<Loaded | null> {
  const url = item.kind === "image" ? (item.downloadUrl ?? sizedImageUrl(item.url, 1536)) : item.url;
  const res = await g.fetchAsset(url, { Accept: "image/*" }, { googleOwnedCookies: item.kind === "image" });
  if (!res.ok) throw new GeminiError(`HTTP ${res.status}`);
  return readImage(res);
}

export interface Rendered {
  content: Content[];
  notes: string[];
}

/**
 * Turns a reply's media into what Claude can use: pictures inline, plus a link per file
 * for the original (and for videos and audio, which are too large to inline).
 */
export async function renderMedia(
  g: Gemini,
  env: Env,
  origin: string,
  items: MediaItem[],
  ids: Ids | undefined,
  opts: { inline: boolean } = { inline: true },
): Promise<Rendered> {
  const out: Rendered = { content: [], notes: [] };
  const counters: Record<string, number> = {};
  let blocked = (await env.GEMINI_KV.get(KV_BLOCK)) !== null;
  let inlined = 0;

  // One after the other, not in parallel: a burst of requests is what Google flags.
  for (const item of items.slice(0, 12)) {
    const n = (counters[item.kind] = (counters[item.kind] ?? 0) + 1);
    const label = `${LABEL[item.kind]} ${n}`;
    const alt = item.alt ? ` (${item.alt.slice(0, 120)})` : "";
    const google = item.kind !== "web_image";

    try {
      const proxied = item.kind === "web_image" ? item.url : await makeLink(env, origin, item, n, ids);
      const wantInline =
        opts.inline && !blocked && (item.kind === "image" || item.kind === "web_image") && inlined < INLINE_MAX_ITEMS;

      if (wantInline) {
        inlined++;
        try {
          const img = await loadInline(g, item);
          if (img) out.content.push({ type: "image", ...img });
          out.notes.push(
            img ? `${label}${alt}: oben eingebettet, Original: ${proxied}` : `${label}${alt}: zu groß zum Einbetten, hier öffnen: ${proxied}`,
          );
        } catch (e) {
          if (google) {
            // Stop asking Google for files for a while.
            blocked = true;
            await env.GEMINI_KV.put(KV_BLOCK, new Date().toISOString(), { expirationTtl: BLOCK_SECONDS });
          }
          out.notes.push(
            `${label}${alt}: Google hat den Abruf vom Worker aus abgelehnt (${(e as Error).message}). ` +
              `Im eigenen, bei Google angemeldeten Browser öffnen: ${item.downloadUrl ?? item.url}`,
          );
        }
      } else if (blocked && google && (item.kind === "image")) {
        out.notes.push(
          `${label}${alt}: wird nicht abgerufen, weil Google den Zugriff vom Worker zuletzt abgelehnt hat. ` +
            `Im eigenen, bei Google angemeldeten Browser öffnen: ${item.downloadUrl ?? item.url}`,
        );
      } else if (item.kind === "video" || item.kind === "audio") {
        out.notes.push(`${label}: ${proxied} (Link gilt 2 Stunden; läuft die Erzeugung noch, in einer Minute erneut öffnen)`);
      } else {
        out.notes.push(`${label}${alt}: ${proxied}`);
      }
    } catch (e) {
      out.notes.push(`${label}${alt}: nicht verfügbar (${(e as Error).message})`);
    }
  }
  if (items.length > 12) out.notes.push(`(${items.length - 12} weitere Dateien nicht aufgeführt)`);
  return out;
}

/* ---------------- /dl/<token> ---------------- */

/** Serves a file Gemini produced, fetched with the stored Google session. The token is the access key. */
export async function handleDownload(req: Request, env: Env, token: string): Promise<Response> {
  const text = (msg: string, status: number) =>
    new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return text("Not found", 404);
  const entry = await env.GEMINI_KV.get<DlEntry>(`dl:${token}`, "json");
  if (!entry) return text("Der Link ist abgelaufen. Bitte die Datei in Gemini neu abrufen (read_chat).", 404);
  if (entry.kind === "image" && (await env.GEMINI_KV.get(KV_BLOCK)) !== null) {
    return text(
      "Google hat Dateiabrufe vom Worker zuletzt abgelehnt, deshalb wird gerade nichts geladen. " +
        "Das Bild lässt sich im eigenen, bei Google angemeldeten Browser öffnen.",
      503,
    );
  }
  const session = await loadSession(env);
  if (!session) return text("Keine Google-Session hinterlegt.", 503);

  const g = new Gemini(env, session);
  try {
    const url = entry.kind === "image" ? (entry.downloadUrl ?? sizedImageUrl(entry.url, 2048)) : entry.url;
    const range = req.headers.get("Range");
    const upstream = await g.fetchAsset(url, range ? { Range: range } : {}, { googleOwnedCookies: true });

    // Without a Range request, 206 means "still being generated".
    if (upstream.status === 206 && !range) return text("Gemini erzeugt die Datei noch. Bitte in einer Minute erneut öffnen.", 202);
    if (upstream.status === 403) {
      await env.GEMINI_KV.put(KV_BLOCK, new Date().toISOString(), { expirationTtl: BLOCK_SECONDS });
    }
    if (!upstream.ok && upstream.status !== 206) return text(`Google antwortet mit HTTP ${upstream.status}.`, 502);

    const headers = new Headers({
      "Content-Type": upstream.headers.get("Content-Type") ?? (entry.kind === "video" ? "video/mp4" : entry.kind === "audio" ? "audio/mpeg" : "application/octet-stream"),
      "Content-Disposition": `inline; filename="${entry.name}"`,
      "Cache-Control": "private, max-age=600",
      "Accept-Ranges": upstream.headers.get("Accept-Ranges") ?? "bytes",
      "X-Content-Type-Options": "nosniff",
    });
    for (const h of ["Content-Range", "Content-Length"]) {
      const v = upstream.headers.get(h);
      if (v && !upstream.headers.get("Content-Encoding")) headers.set(h, v);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (e) {
    return text(`Fehler: ${(e as Error).message}`, 502);
  } finally {
    await g.persist();
  }
}
