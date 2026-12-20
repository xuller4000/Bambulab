import { DurableObject } from "cloudflare:workers";
import { EXTENSION_FILES } from "./extension-files";
import { Gemini } from "./gemini";
import { handleMcp } from "./mcp";
import { handleDownload } from "./media";
import { geminiServer } from "./tools";
import { zip } from "./zip";
import {
  Env,
  loadSession,
  parseCookieInput,
  saveSession,
  Session,
  SessionExpiredError,
  sessionFingerprint,
  describeCookies,
  missingCookies,
} from "./session";

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const notFound = () => new Response("Not found", { status: 404 });

const KEEPALIVE_MS = 60 * 60_000;

/**
 * Keeps the Google session from going stale so the connector never has to ask for a new
 * cookie unless Google itself ends the session. Google rotates __Secure-1PSIDTS on its own
 * every few minutes; we rotate in step and reload the app page to keep the access token fresh.
 *
 * Runs as a Durable Object alarm instead of a cron trigger: the account's five free cron
 * triggers are taken by other connectors. The alarm re-arms itself after every run.
 */
export class KeepAlive extends DurableObject<Env> {
  /** Arms the alarm unless one is already pending. */
  async ensure(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + 5_000);
    }
  }

  async alarm(): Promise<void> {
    try {
      await keepAlive(this.env);
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
    }
  }
}

function armKeepAlive(env: Env): Promise<void> {
  return env.KEEPALIVE.get(env.KEEPALIVE.idFromName("main")).ensure();
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const secret = (env.CONNECTOR_SECRET ?? "").trim();
    if (secret.length < 24) {
      return new Response("CONNECTOR_SECRET fehlt oder ist kürzer als 24 Zeichen.", { status: 500 });
    }
    const [prefix, route = "", ...rest] = new URL(req.url).pathname.split("/").filter(Boolean);
    // Download links carry their own random token and live for two hours.
    if (prefix === "dl" && route && req.method === "GET") return handleDownload(req, env, route);
    if (!prefix || !safeEqual(prefix, secret)) return notFound();
    if (route === "api" && rest.length === 1) return handleApi(req, env, rest[0]);
    if (rest.length) return notFound();

    // Any authorised request makes sure the keep-alive loop is running.
    ctx.waitUntil(armKeepAlive(env).catch(() => {}));

    if (route === "mcp") {
      if (req.method === "GET" && (req.headers.get("Accept") ?? "").includes("text/html")) {
        return Response.redirect(new URL(`/${prefix}/setup`, req.url).toString(), 302);
      }
      return handleMcp(req, env, geminiServer);
    }
    if (route === "setup") return handleSetup(req, env);
    if (route === "extension.zip" && req.method === "GET") {
      return extensionZip(new URL(`/${prefix}/setup`, req.url).toString());
    }
    return notFound();
  },
} satisfies ExportedHandler<Env>;

async function keepAlive(env: Env): Promise<void> {
  const session = await loadSession(env);
  // A session Google has ended stays parked until new cookies arrive via /setup.
  if (!session || session.lastCheckOk === false) return;
  const g = new Gemini(env, session);
  const wasOk = session.lastCheckOk;
  const wasError = session.lastError;
  try {
    await g.rotateCookies();
    await g.ensureInit(true);
    session.lastCheckOk = true;
    session.lastError = undefined;
  } catch (e) {
    session.lastCheckOk = !(e instanceof SessionExpiredError);
    session.lastError = (e as Error).message;
  }
  // Write to KV only when something changed; a timestamp alone is not worth a write.
  if (session.lastCheckOk !== wasOk || session.lastError !== wasError) {
    session.lastCheckAt = new Date().toISOString();
    g.dirty = true;
  }
  await g.persist();
}

/* ---------------- setup page ---------------- */

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

async function handleSetup(req: Request, env: Env): Promise<Response> {
  const current = await loadSession(env);
  if (req.method !== "POST") return page(env, current);

  const form = await req.formData();
  const action = String(form.get("action") ?? "save");

  if (action === "check") {
    if (!current) return page(env, current, "Es sind noch keine Cookies gespeichert.", false);
    return verify(env, current, "check");
  }

  const raw = String(form.get("cookie") ?? "").trim();
  if (!raw) return page(env, current, "Bitte zuerst den Cookie-Wert einfügen.", false);
  let session: Session;
  try {
    session = {
      cookies: parseCookieInput(raw),
      accountIndex: Math.max(0, Math.min(9, Number(form.get("account_index")) || 0)),
      updatedAt: new Date().toISOString(),
    };
  } catch (e) {
    return page(env, current, (e as Error).message, false);
  }
  return verify(env, session, "save");
}

interface VerifyResult {
  ok: boolean;
  expired?: boolean;
  error?: string;
  email?: string;
  statusText?: string | null;
}

/** Checks cookies against Gemini; saves the session on success (and on failed re-checks). */
async function verifyAndSave(env: Env, session: Session, saveOnFailure: boolean): Promise<VerifyResult> {
  const g = new Gemini(env, session);
  try {
    await g.ensureInit(true);
    const { statusText } = await g.userStatus();
    session.lastCheckOk = true;
    session.lastError = undefined;
    session.lastCheckAt = new Date().toISOString();
    await saveSession(env, session);
    return { ok: true, email: session.email, statusText };
  } catch (e) {
    if (saveOnFailure) {
      session.lastCheckOk = false;
      session.lastError = (e as Error).message;
      session.lastCheckAt = new Date().toISOString();
      await saveSession(env, session);
    }
    const expired = e instanceof SessionExpiredError;
    return {
      ok: false,
      expired,
      error: expired
        ? "Google hat die Cookies nicht akzeptiert. Ist der Wert vollständig und bist du im Browser noch bei gemini.google.com angemeldet? Stimmt der Konto-Index?"
        : `Fehler: ${(e as Error).message}`,
    };
  }
}

async function verify(env: Env, session: Session, action: "save" | "check"): Promise<Response> {
  const r = await verifyAndSave(env, session, action === "check");
  if (r.ok) {
    const who = r.email ? ` als ${r.email}` : "";
    const extra = r.statusText ? ` Hinweis vom Konto: ${r.statusText}.` : "";
    return page(env, session, `Verbindung funktioniert${who}.${extra}`);
  }
  return page(env, action === "check" ? session : await loadSession(env), r.error!, false);
}

/* ---------------- JSON API for the browser extension ---------------- */

async function handleApi(req: Request, env: Env, action: string): Promise<Response> {
  const json = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  if (action === "status" && req.method === "GET") {
    const s = await loadSession(env);
    if (!s) return json({ configured: false, ok: false });
    return json({
      configured: true,
      ok: s.lastCheckOk !== false,
      email: s.email ?? null,
      accountIndex: s.accountIndex,
      updatedAt: s.updatedAt,
      lastCheckAt: s.lastCheckAt ?? null,
      lastRotateAt: s.lastRotateAt ?? null,
      lastError: s.lastError ?? null,
      fingerprint: await sessionFingerprint(s.cookies),
    });
  }

  if (action === "cookie" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as { cookie?: unknown; accountIndex?: unknown } | null;
    const raw = typeof body?.cookie === "string" ? body.cookie.trim() : "";
    if (!raw) return json({ ok: false, error: "cookie fehlt" }, 400);
    let session: Session;
    try {
      session = {
        cookies: parseCookieInput(raw),
        accountIndex: Math.max(0, Math.min(9, Number(body?.accountIndex) || 0)),
        updatedAt: new Date().toISOString(),
      };
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 400);
    }
    const r = await verifyAndSave(env, session, false);
    return json(r, r.ok ? 200 : r.expired ? 401 : 502);
  }

  return json({ ok: false, error: "not found" }, 404);
}

function extensionZip(setupUrl: string): Response {
  const files = { ...EXTENSION_FILES, "config.json": JSON.stringify({ connectorUrl: setupUrl }, null, 2) };
  return new Response(zip(files), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="gemini-connector-extension.zip"',
      "Cache-Control": "no-store",
    },
  });
}

async function page(env: Env, session: Session | null, message?: string, ok = true): Promise<Response> {
  const tz = env.TIMEZONE || "Europe/Berlin";
  const fp = session ? await sessionFingerprint(session.cookies) : null;
  const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString("de-DE", { timeZone: tz }) : "–");

  const status = session
    ? `<div class="card ${session.lastCheckOk === false ? "bad" : "good"}">
         <b>Status:</b> ${session.lastCheckOk === false ? "Session-Problem" : "aktiv"}<br>
         Konto: ${esc(session.email ?? "unbekannt")}${session.accountIndex ? ` (Index ${session.accountIndex})` : ""}<br>
         Cookie-Kennung: ${fp ?? "–"}<br>
         Gespeichert: ${esc(describeCookies(session.cookies))}<br>
         ${missingCookies(session.cookies).length ? `<b>Es fehlen:</b> ${esc(missingCookies(session.cookies).join(", "))}. Das reicht meist nicht. Bitte den kompletten Header String exportieren.<br>` : ""}
         Cookies zuletzt aktualisiert: ${fmt(session.updatedAt)}<br>
         Letzte Prüfung: ${fmt(session.lastCheckAt)}<br>
         Letzte Cookie-Erneuerung: ${fmt(session.lastRotateAt)}<br>
         ${session.lastError ? `Letzter Fehler: ${esc(session.lastError)}` : ""}
       </div>`
    : `<div class="card">Noch keine Cookies hinterlegt.</div>`;

  const banner = message ? `<div class="card ${ok ? "good" : "bad"}">${esc(message)}</div>` : "";

  const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Gemini-Connector · Setup</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 680px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.4rem; }
  .card { border: 1px solid #8884; border-radius: 10px; padding: .8rem 1rem; margin: 1rem 0; }
  .good { border-color: #2a8; background: #2a81; }
  .bad { border-color: #c44; background: #c441; }
  label { display: block; font-weight: 600; margin: 1rem 0 .3rem; }
  textarea, input[type=number] { width: 100%; box-sizing: border-box; font: 13px monospace; padding: .5rem; border-radius: 8px; border: 1px solid #8886; background: #0001; }
  textarea { min-height: 120px; }
  button { font: inherit; padding: .5rem 1.1rem; border-radius: 8px; border: 0; background: #4668ee; color: #fff; cursor: pointer; margin-right: .5rem; }
  button.sec { background: #8883; color: inherit; }
  details { margin: 1rem 0; } summary { cursor: pointer; font-weight: 600; }
  .hint { color: #888; font-size: .9rem; }
  ol { padding-left: 1.3rem; } li { margin: .25rem 0; }
  code { background: #8882; padding: .1rem .3rem; border-radius: 4px; }
</style></head>
<body>
<h1>Gemini-Connector</h1>
<p>Dieser Connector bedient den Gemini-Chat mit deinem angemeldeten Google-Konto. Er hält die Session automatisch warm; nur wenn Google sie beendet, müssen die Cookies hier erneuert werden.</p>
${banner}
${status}

<div class="card">
  <b>Am Handy (Android)</b>
  <ol>
    <li>Firefox installieren und darin über Menü → <b>Erweiterungen</b> die Erweiterung <b>Cookie-Editor</b> (von cgagnier) hinzufügen.</li>
    <li>In Firefox <code>gemini.google.com</code> öffnen und mit dem HM-Konto anmelden.</li>
    <li>Menü → Erweiterungen → <b>Cookie-Editor</b> → unten <b>Export</b> → <b>Header String</b>. Der Wert liegt jetzt in der Zwischenablage.</li>
    <li>Diese Seite öffnen (gern als Lesezeichen) und unten auf <b>Einfügen</b>, dann <b>Speichern &amp; prüfen</b>.</li>
  </ol>
  <p class="hint">Danach in Firefox nicht bei Google abmelden, sonst werden auch die Cookies des Connectors ungültig.</p>
</div>

<form method="post">
  <label for="cookie">Cookie-Wert von gemini.google.com</label>
  <textarea id="cookie" name="cookie" placeholder="__Secure-1PSID=...; __Secure-1PSIDTS=...; ...  (Header String, JSON oder cookies.txt)" required></textarea>
  <p><button type="button" id="paste" class="sec">Einfügen</button> <span id="pasteinfo" class="hint"></span></p>
  <label for="account_index">Konto-Index (bei mehreren Google-Logins im Browser; sonst 0)</label>
  <input id="account_index" name="account_index" type="number" min="0" max="9" value="${session?.accountIndex ?? 0}">
  <p>
    <button type="submit" name="action" value="save">Speichern &amp; prüfen</button>
    <button type="submit" name="action" value="check" class="sec">Nur prüfen</button>
  </p>
</form>

<details>
  <summary>Am PC: eigene Browser-Erweiterung</summary>
  <p>Liest die Cookies aus, zeigt sie an und überträgt sie mit einem Klick hierher. Deine Connector-URL ist schon eingetragen.</p>
  <p><a href="extension.zip"><button type="button">Erweiterung herunterladen</button></a></p>
  <p><b>Chrome / Edge:</b> ZIP entpacken → <code>chrome://extensions</code> → „Entwicklermodus“ an → „Entpackte Erweiterung laden“ → Ordner wählen.</p>
  <p><b>Firefox:</b> <code>about:debugging#/runtime/this-firefox</code> → „Temporäres Add-on laden“ → <code>manifest.json</code> wählen (bis zum nächsten Neustart).</p>
</details>

<details>
  <summary>Am PC ohne Erweiterung</summary>
  <ol>
    <li>Bei <code>gemini.google.com</code> anmelden, Entwicklertools öffnen (F12) → <b>Netzwerk</b>.</li>
    <li>Seite neu laden, den ersten Request an <code>gemini.google.com</code> anklicken.</li>
    <li>Unter <b>Request Headers</b> den Wert der Zeile <code>Cookie:</code> kopieren und oben einfügen.</li>
  </ol>
  <p>Mehrere Google-Konten im Browser: Die Zahl aus <code>gemini.google.com/u/<b>1</b>/app</code> als Konto-Index eintragen.</p>
</details>

<script>
  document.getElementById("paste").addEventListener("click", async () => {
    const info = document.getElementById("pasteinfo");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) { info.textContent = "Zwischenablage ist leer."; return; }
      document.getElementById("cookie").value = text;
      info.textContent = /__Secure-1PSID[=\"]/.test(text)
        ? "Eingefügt, __Secure-1PSID ist dabei."
        : "Eingefügt, aber __Secure-1PSID fehlt. Richtige Seite exportiert?";
    } catch {
      info.textContent = "Kein Zugriff auf die Zwischenablage. Lange ins Feld tippen und „Einfügen“ wählen.";
    }
  });
</script>
</body></html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
