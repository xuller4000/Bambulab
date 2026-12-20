import {
  absorbCookies,
  cookieHeader,
  describeCookies,
  Env,
  missingCookies,
  saveSession,
  Session,
  SessionExpiredError,
  sessionFingerprint,
} from "./session";

/**
 * Talks to gemini.google.com the way the web app does: the page hands out an access
 * token (SNlM0e), chat turns go to StreamGenerate, everything else to batchexecute.
 * Field positions follow the open-source gemini-webapi project (2.1.x).
 */

const ORIGIN = "https://gemini.google.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36";
const MODEL_HEADER_KEY = "x-goog-ext-525001261-jspb";
const BATCH_MODEL_HEADER = [1, null, null, null, null, null, null, null, [4, 5, 6, 8], null, null, null, null, null, null, null];

const RPC = {
  USER_STATUS: "otAQ7b",
  LIST_CHATS: "MaZiqc",
  READ_CHAT: "hNvQHb",
} as const;

const ERROR_TEXT: Record<number, string> = {
  1013: "Gemini meldet einen vorübergehenden Fehler (1013). Bitte gleich nochmal versuchen.",
  1037: "Nutzungslimit für dieses Modell erreicht (1037). Anderes Modell wählen oder später nochmal.",
  1050: "Das Modell passt nicht zum bisherigen Chatverlauf (1050). Im selben Chat dasselbe Modell verwenden.",
  1052: "Gemini kennt den Modell-Header nicht (1052). Modell weglassen oder list_models neu abrufen.",
  1060: "Google blockiert die IP des Workers vorübergehend (1060).",
};

const ACCOUNT_STATUS: Record<number, string> = {
  1014: "Zugriff vorübergehend eingeschränkt",
  1016: "nicht angemeldet, Cookies abgelaufen",
  1021: "Konto abgelehnt",
  1033: "Konto hat Vertrauensprüfung nicht bestanden",
  1040: "neue Nutzungsbedingungen müssen im Browser bestätigt werden",
  1042: "neue Nutzungsbedingungen müssen im Browser bestätigt werden",
  1054: "Zugriff gesperrt",
  1057: "Zugriff braucht eine Freigabe",
  1060: "Gemini ist in dieser Region nicht verfügbar",
};

export class GeminiError extends Error {}

interface InitData {
  at: string;
  bl?: string;
  fsid?: string;
  hl: string;
  email?: string;
  fp: string | null;
  ts: number;
}

export interface Model {
  id: string;
  name: string;
  displayName: string;
  description: string;
  capacity: number;
  capacityField: number;
  number: number;
}

/** Chat state Gemini needs to continue a conversation: [cid, rid, rcid, ..., context]. */
export type ChatMeta = (string | null)[];

export type MediaKind = "image" | "web_image" | "video" | "audio";

/** A picture, video or audio file Gemini attached to a reply. */
export interface MediaItem {
  kind: MediaKind;
  url: string;
  thumbnail?: string;
  alt?: string;
  /** Only for generated images: id needed to ask for the original size. */
  imageId?: string;
  /** Direct download link of a generated image (a google.com host, so the session cookies apply). */
  downloadUrl?: string;
}

export interface Reply {
  text: string;
  thoughts: string;
  chatId: string;
  replyId: string;
  candidateId: string;
  meta: ChatMeta;
  droppedMedia: boolean;
  media: MediaItem[];
}

export interface ChatInfo {
  id: string;
  title: string;
  pinned: boolean;
  time: number | null;
}

export interface ChatTurn {
  role: "user" | "model";
  text: string;
  media?: MediaItem[];
  /** Ids of this turn, needed to fetch its generated images in full size. */
  ids?: { cid: string; rid: string; rcid: string };
}

/** Reads a nested value without throwing on missing levels. */
export function at(obj: unknown, ...path: number[]): any {
  let cur: any = obj;
  for (const p of path) {
    if (!Array.isArray(cur) || p >= cur.length) return undefined;
    cur = cur[p];
  }
  return cur;
}

/**
 * Google answers with ")]}'" followed by length-prefixed frames, one JSON array per
 * line. Returns all parts of all frames, each part being an array like ["wrb.fr", id, "<json>"].
 */
export function parseParts(text: string): any[][] {
  const parts: any[][] = [];
  const body = text.replace(/^\)\]\}'/, "");
  for (const line of body.split("\n")) {
    const l = line.trim();
    if (!l.startsWith("[")) continue;
    let frame: unknown;
    try {
      frame = JSON.parse(l);
    } catch {
      continue;
    }
    if (!Array.isArray(frame)) continue;
    for (const part of frame) if (Array.isArray(part)) parts.push(part);
  }
  return parts;
}

const ARTIFACTS_RE = /https?:\/\/googleusercontent\.com\/(?:\w+\/)+[\w-]+\n*/g;
const CARD_CONTENT_RE = /^https?:\/\/googleusercontent\.com\/card_content\/\d+/;

export function candidateText(cand: unknown): { text: string; dropped: boolean } {
  let text: string = at(cand, 1, 0) ?? "";
  if (CARD_CONTENT_RE.test(text)) text = at(cand, 22, 0) || text;
  const cleaned = text.replace(ARTIFACTS_RE, "");
  return { text: cleaned.trim(), dropped: cleaned !== text };
}

/**
 * Reads field `index` of a JSPB array: the positional slot, or the sparse bundle in the last
 * element (a dict keyed by field number + 1) when the position is empty.
 */
export function getField(container: unknown, index: number): any {
  if (!Array.isArray(container) || !container.length) return undefined;
  const empty = (v: unknown) =>
    v === null || v === undefined || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length);
  let value = index < container.length ? container[index] : undefined;
  if (empty(value) || (value && typeof value === "object" && !Array.isArray(value))) {
    const last = container[container.length - 1];
    value = last && typeof last === "object" && !Array.isArray(last) ? (last as Record<string, unknown>)[String(index + 1)] : undefined;
  }
  return empty(value) ? undefined : value;
}

const isUrl = (v: unknown): v is string => typeof v === "string" && /^https:\/\//.test(v);

/** The download link sits in an entry of g[3] as [..., [<empty>, "<url>", <empty>]] at position 7. */
function findDownloadUrl(g: unknown): string | undefined {
  const slot = at(g, 3);
  if (!Array.isArray(slot)) return undefined;
  for (const entry of slot) {
    const u = at(entry, 7, 1);
    if (isUrl(u)) return u;
  }
  return undefined;
}

/** Pictures, videos and audio of one reply candidate. Field numbers follow gemini-webapi. */
export function extractMedia(cand: unknown): MediaItem[] {
  const rich = at(cand, 12);
  const out: MediaItem[] = [];

  // Images Gemini generated (field 7)
  const generated = at(getField(rich, 7), 0);
  if (Array.isArray(generated)) {
    for (const g of generated) {
      const url = at(g, 0, 3, 3);
      if (isUrl(url)) {
        out.push({
          kind: "image",
          url,
          alt: at(g, 0, 3, 2) || "",
          imageId: at(g, 1, 0) || undefined,
          downloadUrl: findDownloadUrl(g),
        });
      }
    }
  }

  // Images found on the web (field 1)
  const web = getField(rich, 1);
  if (Array.isArray(web)) {
    for (const w of web) {
      const url = at(w, 0, 0, 0);
      if (isUrl(url)) out.push({ kind: "web_image", url, alt: at(w, 0, 4) || "" });
    }
  }

  // Generated video (field 59)
  const videoUrls = at(getField(rich, 59), 0, 0, 0, 0, 7);
  if (Array.isArray(videoUrls) && isUrl(videoUrls[1])) {
    out.push({ kind: "video", url: videoUrls[1], thumbnail: isUrl(videoUrls[0]) ? videoUrls[0] : undefined });
  }

  // Generated music / clip (field 86): [0] audio, [1] video
  const media = getField(rich, 86);
  const mp3 = at(media, 0, 1, 7);
  if (Array.isArray(mp3) && isUrl(mp3[1])) out.push({ kind: "audio", url: mp3[1], thumbnail: isUrl(mp3[0]) ? mp3[0] : undefined });
  const mp4 = at(media, 1, 1, 7);
  if (Array.isArray(mp4) && isUrl(mp4[1])) out.push({ kind: "video", url: mp4[1], thumbnail: isUrl(mp4[0]) ? mp4[0] : undefined });

  return out;
}

/** Google image URLs take a size suffix: "=s1536-rj" is a JPEG scaled to 1536 px. */
export function sizedImageUrl(url: string, size: number): string {
  return `${url.replace(/=(?:s\d+|w\d+|h\d+)[-\w]*$/i, "")}=s${size}-rj`;
}

/** Parses a StreamGenerate response. Exported for tests. */
export function parseGenerate(text: string, startMeta: ChatMeta): Reply {
  const meta: ChatMeta = startMeta.slice();
  const merge = (values: unknown) => {
    if (!Array.isArray(values)) return;
    values.forEach((v, i) => {
      if (i < 10 && v !== null && v !== undefined) meta[i] = String(v);
    });
  };

  let best = null as { text: string; thoughts: string; rcid: string; dropped: boolean; media: MediaItem[] } | null;

  for (const part of parseParts(text)) {
    const code = at(part, 5, 2, 0, 1, 0);
    if (typeof code === "number") {
      throw new GeminiError(ERROR_TEXT[code] ?? `Gemini hat mit Fehlercode ${code} abgebrochen.`);
    }
    const inner = at(part, 2);
    if (typeof inner !== "string") continue;
    let body: unknown;
    try {
      body = JSON.parse(inner);
    } catch {
      continue;
    }
    merge(at(body, 1));
    const context = at(body, 25);
    if (typeof context === "string") meta[9] = context;

    const candidates = at(body, 4);
    if (Array.isArray(candidates) && candidates.length) {
      const cand = candidates[0];
      const rcid = at(cand, 0);
      if (typeof rcid !== "string" || !rcid) continue;
      const { text: t, dropped } = candidateText(cand);
      const thoughts: string = at(cand, 37, 0, 0) ?? "";
      const found = extractMedia(cand);
      // The stream repeats the full text so far; keep the longest version of each field.
      const prev = best;
      best = {
        text: prev && prev.text.length > t.length ? prev.text : t,
        thoughts: prev && prev.thoughts.length > thoughts.length ? prev.thoughts : thoughts,
        rcid,
        dropped: dropped || (prev?.dropped ?? false),
        media: prev && prev.media.length > found.length ? prev.media : found,
      };
    }
  }

  if (!best || (!best.text && !best.dropped && !best.media.length)) {
    throw new GeminiError(
      "Gemini hat keine Antwort geliefert. Möglich sind ein Filter, ein Limit oder ein geändertes Antwortformat.",
    );
  }
  meta[2] = best.rcid;
  return {
    text: best.text,
    thoughts: best.thoughts,
    chatId: meta[0] ?? "",
    replyId: meta[1] ?? "",
    candidateId: best.rcid,
    meta,
    droppedMedia: best.dropped && !best.media.length,
    media: best.media,
  };
}

export function emptyMeta(): ChatMeta {
  return ["", "", "", null, null, null, null, null, null, ""];
}

function computeCapacity(tier: unknown, caps: unknown): [number, number] {
  const t = Array.isArray(tier) ? tier : [];
  const c = Array.isArray(caps) ? caps : [];
  if (t.includes(21)) return [1, 13];
  if (t.includes(22)) return [2, 13];
  if (c.includes(115)) return [4, 12];
  if (t.includes(16) || c.includes(106)) return [3, 12];
  return t.includes(8) || c.includes(19) ? [2, 12] : [1, 12];
}

function slug(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, "-");
}

export class Gemini {
  /** True when cookies changed and the session must be saved. */
  dirty = false;
  private init?: InitData;
  private reqid = 10000 + Math.floor(Math.random() * 90000);
  private readonly sid = crypto.randomUUID().toUpperCase();

  constructor(
    private readonly env: Env,
    readonly session: Session,
  ) {}

  private get base(): string {
    return this.session.accountIndex > 0 ? `/u/${this.session.accountIndex}` : "";
  }

  private nextReqId(): string {
    const id = this.reqid;
    this.reqid += 100000;
    return String(id);
  }

  async persist(): Promise<void> {
    if (!this.dirty) return;
    this.session.updatedAt = new Date().toISOString();
    await saveSession(this.env, this.session);
    this.dirty = false;
  }

  private async send(url: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    let current = url;
    let method = init.method ?? "GET";
    let body = init.body;
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(current, {
        method,
        body,
        redirect: "manual",
        headers: {
          "User-Agent": UA,
          "Accept-Language": "de-DE,de;q=0.9,en;q=0.8",
          ...init.headers,
          Cookie: cookieHeader(this.session.cookies),
        },
      });
      if (absorbCookies(this.session.cookies, res)) this.dirty = true;
      if (res.status < 300 || res.status >= 400) return res;
      const loc = res.headers.get("Location");
      if (!loc) return res;
      const next = new URL(loc, current);
      if (next.hostname === "accounts.google.com" || /ServiceLogin|signin/i.test(next.pathname)) {
        const missing = missingCookies(this.session.cookies);
        throw new SessionExpiredError(
          `Google leitet zur Anmeldung um (${next.hostname}${next.pathname}). Gespeichert sind ${describeCookies(this.session.cookies)}.` +
            (missing.length
              ? ` Es fehlen: ${missing.join(", ")}. Bitte den kompletten Cookie-Header exportieren, nicht nur einzelne Cookies.`
              : " Die Cookies sind vollständig, wurden aber abgelehnt: abgemeldet, abgelaufen oder vom Konto widerrufen."),
        );
      }
      current = next.toString();
      method = "GET";
      body = undefined;
    }
    throw new GeminiError("Zu viele Weiterleitungen.");
  }

  /** Loads the app page for the access token. Cached in KV for 20 minutes. */
  async ensureInit(force = false): Promise<InitData> {
    const fp = await sessionFingerprint(this.session.cookies);
    if (!force && this.init && this.init.fp === fp) return this.init;
    if (!force) {
      const cached = await this.env.GEMINI_KV.get<InitData>("init", "json");
      if (cached && cached.fp === fp && Date.now() - cached.ts < 20 * 60_000) {
        this.init = cached;
        return cached;
      }
    }

    const res = await this.send(`${ORIGIN}${this.base}/app`, {
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) throw new GeminiError(`gemini.google.com antwortet mit HTTP ${res.status}.`);
    const html = await res.text();
    const pick = (key: string) => html.match(new RegExp(`"${key}":\\s*"(.*?)"`))?.[1];
    const token = pick("SNlM0e");
    if (!token) {
      throw new SessionExpiredError(
        "Gemini hat die Seite ohne Anmeldung ausgeliefert. Die Cookies sind abgelaufen oder gehören nicht zu diesem Konto-Index.",
      );
    }
    const email = pick("oPEP7c");
    if (email && email.includes("@")) this.session.email = email;
    this.init = {
      at: token,
      bl: pick("cfb2h"),
      fsid: pick("FdrFJe"),
      hl: pick("TuX5cc") || "de",
      email,
      fp,
      ts: Date.now(),
    };
    await this.env.GEMINI_KV.put("init", JSON.stringify(this.init), { expirationTtl: 3600 });
    return this.init;
  }

  private baseHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
      Origin: ORIGIN,
      Referer: `${ORIGIN}/`,
      "X-Same-Domain": "1",
    };
  }

  private async batch(rpcid: string, payload: unknown, retry = true): Promise<any[]> {
    const init = await this.ensureInit();
    const params = new URLSearchParams({
      rpcids: rpcid,
      "source-path": `${this.base}/app`,
      hl: init.hl,
      _reqid: this.nextReqId(),
      rt: "c",
    });
    if (init.bl) params.set("bl", init.bl);
    if (init.fsid) params.set("f.sid", init.fsid);
    const body = new URLSearchParams({
      at: init.at,
      "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
    });
    const res = await this.send(`${ORIGIN}${this.base}/_/BardChatUi/data/batchexecute?${params}`, {
      method: "POST",
      body,
      headers: {
        ...this.baseHeaders(),
        [MODEL_HEADER_KEY]: JSON.stringify([...BATCH_MODEL_HEADER, this.sid]),
        "x-goog-ext-73010989-jspb": "[0]",
      },
    });
    if (res.status === 400 && retry) {
      await this.ensureInit(true);
      return this.batch(rpcid, payload, false);
    }
    if (res.status === 401 || res.status === 403) throw new SessionExpiredError();
    if (!res.ok) throw new GeminiError(`batchexecute ${rpcid}: HTTP ${res.status}`);
    const out: any[] = [];
    for (const part of parseParts(await res.text())) {
      if (at(part, 1) !== rpcid) continue;
      if (at(part, 5, 0) === 7) throw new SessionExpiredError("Google verweigert den Zugriff (nicht angemeldet).");
      const s = at(part, 2);
      if (typeof s !== "string") continue;
      try {
        out.push(JSON.parse(s));
      } catch {
        /* ignore broken part */
      }
    }
    return out;
  }

  /** Account status and the models this account may use. */
  async userStatus(): Promise<{ status: number | null; statusText: string | null; models: Model[] }> {
    const [body] = await this.batch(RPC.USER_STATUS, []);
    const status: number | null = at(body, 14) ?? null;
    const statusText = status && status !== 1000 ? ACCOUNT_STATUS[status] ?? `Status ${status}` : null;
    if (status === 1016) throw new SessionExpiredError("Gemini meldet: nicht angemeldet (1016).");
    const [capacity, capacityField] = computeCapacity(at(body, 16), at(body, 17));
    const models: Model[] = [];
    for (const m of at(body, 15) ?? []) {
      const id = at(m, 0);
      if (typeof id !== "string" || !id) continue;
      const category = String(at(m, 1) || at(m, 10) || "");
      const display = String(at(m, 11) || at(m, 19) || at(m, 1) || "");
      const num = at(m, 17);
      const num2 = at(m, 9);
      models.push({
        id,
        name: category ? `gemini-${slug(category)}` : display ? `gemini-${slug(display)}` : `gemini-${id}`,
        displayName: display || category || id,
        description: String(at(m, 12) || at(m, 2) || ""),
        capacity,
        capacityField,
        number: typeof num === "number" ? num : typeof num2 === "number" ? num2 : 1,
      });
    }
    return { status, statusText, models };
  }

  async models(): Promise<Model[]> {
    const fp = await sessionFingerprint(this.session.cookies);
    const cached = await this.env.GEMINI_KV.get<{ fp: string | null; models: Model[] }>("models", "json");
    if (cached && cached.fp === fp && cached.models.length) return cached.models;
    const { models } = await this.userStatus();
    await this.env.GEMINI_KV.put("models", JSON.stringify({ fp, models }), { expirationTtl: 6 * 3600 });
    return models;
  }

  async resolveModel(name: string): Promise<Model> {
    const models = await this.models();
    const q = slug(name).replace(/^gemini-/, "");
    const norm = (s: string) => slug(s).replace(/^gemini-/, "");
    const hit =
      models.find((m) => m.id === name) ??
      models.find((m) => norm(m.name) === q || norm(m.displayName) === q) ??
      models.find((m) => norm(m.name).includes(q) || norm(m.displayName).includes(q));
    if (!hit) {
      const names = models.map((m) => `${m.name} (${m.displayName})`).join(", ");
      throw new GeminiError(`Modell "${name}" gibt es für dieses Konto nicht. Verfügbar: ${names || "keine Liste erhalten"}.`);
    }
    return hit;
  }

  async generate(opts: {
    prompt: string;
    meta?: ChatMeta;
    model?: Model;
    temporary?: boolean;
    thinking?: boolean;
  }): Promise<Reply> {
    const send = async (): Promise<Response> => {
      const init = await this.ensureInit();
      const think = opts.thinking ? 2 : 1;
      const req: unknown[] = new Array(81).fill(null);
      req[0] = [opts.prompt, 0, null, null, null, null, 0];
      req[1] = [init.hl];
      req[2] = opts.meta ?? emptyMeta();
      req[6] = [1];
      req[7] = 1;
      req[10] = 1;
      req[11] = 0;
      req[17] = [[0]];
      req[18] = 0;
      req[27] = 1;
      req[30] = [4];
      req[41] = [1];
      if (opts.temporary) req[45] = 1;
      req[53] = 0;
      req[61] = [];
      req[68] = 1;
      req[79] = 1;
      req[80] = think;
      const uuid = crypto.randomUUID().toUpperCase();
      req[59] = uuid;

      const headers: Record<string, string> = {
        ...this.baseHeaders(),
        "x-goog-ext-525005358-jspb": JSON.stringify([uuid, 1]),
      };
      const m = opts.model;
      if (m) {
        const tail = m.capacityField === 13 ? [null, m.capacity] : [m.capacity];
        headers[MODEL_HEADER_KEY] = JSON.stringify([
          1, null, null, null, m.id, null, null, 0, [4, 5, 6, 8], null, null, ...tail, null, null, m.number, think, this.sid,
        ]);
        headers["x-goog-ext-73010989-jspb"] = "[0]";
        headers["x-goog-ext-73010990-jspb"] = "[0,0,0]";
        req[79] = m.number;
      }

      const params = new URLSearchParams({ hl: init.hl, _reqid: this.nextReqId(), rt: "c" });
      if (init.bl) params.set("bl", init.bl);
      if (init.fsid) params.set("f.sid", init.fsid);
      return this.send(
        `${ORIGIN}${this.base}/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?${params}`,
        {
          method: "POST",
          headers,
          body: new URLSearchParams({ at: init.at, "f.req": JSON.stringify([null, JSON.stringify(req)]) }),
        },
      );
    };

    let res = await send();
    if (res.status === 400) {
      // Usually a stale access token.
      await this.ensureInit(true);
      res = await send();
    }
    if (res.status === 401 || res.status === 403) throw new SessionExpiredError();
    if (!res.ok) throw new GeminiError(`Gemini antwortet mit HTTP ${res.status}.`);
    return parseGenerate(await res.text(), opts.meta ?? emptyMeta());
  }

  async listChats(limit: number): Promise<ChatInfo[]> {
    const chats = new Map<string, ChatInfo>();
    for (const flag of [1, 0]) {
      for (const body of await this.batch(RPC.LIST_CHATS, [limit, null, [flag, null, 1]])) {
        for (const c of at(body, 2) ?? []) {
          const id = at(c, 0);
          if (typeof id !== "string" || chats.has(id)) continue;
          const ts = at(c, 5);
          chats.set(id, {
            id,
            title: String(at(c, 1) ?? ""),
            pinned: Boolean(at(c, 2)),
            time: Array.isArray(ts) ? Number(ts[0]) : null,
          });
        }
      }
    }
    return [...chats.values()].sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, limit);
  }

  /** Turns in chronological order, plus the ids needed to continue the chat. */
  async readChat(cid: string, limit: number): Promise<{ turns: ChatTurn[]; rid: string; rcid: string }> {
    const turns: ChatTurn[] = [];
    let rid = "";
    let rcid = "";
    for (const body of await this.batch(RPC.READ_CHAT, [cid, limit, null, 1, [1], [4], null, 1])) {
      const list = at(body, 0);
      if (!Array.isArray(list)) continue;
      // Gemini lists the newest turn first.
      for (const t of list) {
        const cands = at(t, 3, 0);
        const cand = Array.isArray(cands) ? cands[0] : undefined;
        if (!rid) {
          rid = at(t, 0, 1) ?? "";
          rcid = at(cand, 0) ?? "";
        }
        if (cand) {
          const media = extractMedia(cand);
          turns.push({
            role: "model",
            text: candidateText(cand).text,
            media: media.length ? media : undefined,
            ids: { cid, rid: at(t, 0, 1) ?? "", rcid: at(cand, 0) ?? "" },
          });
        }
        const user = at(t, 2, 0, 0);
        if (typeof user === "string" && user) turns.push({ role: "user", text: user });
      }
      break;
    }
    return { turns: turns.reverse(), rid, rcid };
  }

  /**
   * Downloads a file Gemini points to. The session cookies go only to google.com hosts;
   * googleusercontent.com and others get none. Redirects are followed by hand so a bounce
   * to the Google login can be told apart from a real answer.
   */
  async fetchAsset(
    url: string,
    headers: Record<string, string> = {},
    opts: { googleOwnedCookies?: boolean; timeoutMs?: number } = {},
  ): Promise<Response> {
    let current = url;
    for (let hop = 0; hop < 6; hop++) {
      const u = new URL(current);
      if (u.protocol !== "https:") throw new GeminiError("Nur https-Adressen werden geladen.");
      const isGoogle = u.hostname === "google.com" || u.hostname.endsWith(".google.com");
      // Fallback only: Google's own content hosts, never anything else.
      const isOwned = isGoogle || u.hostname === "googleusercontent.com" || u.hostname.endsWith(".googleusercontent.com");
      const h: Record<string, string> = { "User-Agent": UA, Referer: `${ORIGIN}/`, "Accept-Language": "de-DE,de;q=0.9,en;q=0.8", ...headers };
      if (isGoogle || (opts.googleOwnedCookies && isOwned)) h.Cookie = cookieHeader(this.session.cookies);
      const res = await fetch(current, { headers: h, redirect: "manual", signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) });
      if (isGoogle && absorbCookies(this.session.cookies, res)) this.dirty = true;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        if (!loc) return res;
        const next = new URL(loc, current);
        if (next.hostname === "accounts.google.com") throw new SessionExpiredError("Google leitet beim Laden der Datei zur Anmeldung um.");
        current = next.toString();
        continue;
      }
      return res;
    }
    throw new GeminiError("Zu viele Weiterleitungen beim Laden der Datei.");
  }

  /** Lets Google issue a fresh __Secure-1PSIDTS, as the browser does every few minutes. */
  async rotateCookies(): Promise<boolean> {
    const before = this.session.cookies["__Secure-1PSIDTS"];
    const res = await fetch("https://accounts.google.com/RotateCookies", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://accounts.google.com",
        "User-Agent": UA,
        Cookie: cookieHeader(this.session.cookies),
      },
      body: '[000,"-0000000000000000000"]',
    });
    if (absorbCookies(this.session.cookies, res)) this.dirty = true;
    if (res.status === 401) throw new SessionExpiredError("Google lehnt die Cookie-Erneuerung ab (401).");
    if (!res.ok) throw new GeminiError(`RotateCookies: HTTP ${res.status}`);
    const changed = this.session.cookies["__Secure-1PSIDTS"] !== before;
    // Only a real change is worth a KV write (free plan: 1000 writes a day for the whole account).
    if (changed) {
      this.session.lastRotateAt = new Date().toISOString();
      this.dirty = true;
    }
    return changed;
  }
}
