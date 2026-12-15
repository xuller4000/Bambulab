import { DurableObject } from "cloudflare:workers";
import { Gemini } from "./gemini";
import { handleMcp } from "./mcp";
import { geminiServer } from "./tools";
import {
  Env,
  loadSession,
  parseCookieInput,
  saveSession,
  Session,
  SessionExpiredError,
  sessionFingerprint,
} from "./session";

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const notFound = () => new Response("Not found", { status: 404 });

const KEEPALIVE_MS = 10 * 60_000;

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
    if (!prefix || !safeEqual(prefix, secret) || rest.length) return notFound();

    // Any authorised request makes sure the keep-alive loop is running.
    ctx.waitUntil(armKeepAlive(env).catch(() => {}));

    if (route === "mcp") {
      if (req.method === "GET" && (req.headers.get("Accept") ?? "").includes("text/html")) {
        return Response.redirect(new URL(`/${prefix}/setup`, req.url).toString(), 302);
      }
      return handleMcp(req, env, geminiServer);
    }
    if (route === "setup") return handleSetup(req, env);
    return notFound();
  },
} satisfies ExportedHandler<Env>;

async function keepAlive(env: Env): Promise<void> {
  const session = await loadSession(env);
  // A session Google has ended stays parked until new cookies arrive via /setup.
  if (!session || session.lastCheckOk === false) return;
  const g = new Gemini(env, session);
  try {
    await g.rotateCookies();
    await g.ensureInit(true);
    session.lastCheckOk = true;
    session.lastError = undefined;
  } catch (e) {
    session.lastCheckOk = !(e instanceof SessionExpiredError);
    session.lastError = (e as Error).message;
  }
  session.lastCheckAt = new Date().toISOString();
  g.dirty = true;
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

async function verify(env: Env, session: Session, action: "save" | "check"): Promise<Response> {
  const g = new Gemini(env, session);
  try {
    await g.ensureInit(true);
    const { statusText } = await g.userStatus();
    session.lastCheckOk = true;
    session.lastError = undefined;
    session.lastCheckAt = new Date().toISOString();
    await saveSession(env, session);
    const who = session.email ? ` als ${session.email}` : "";
    const extra = statusText ? ` Hinweis vom Konto: ${statusText}.` : "";
    return page(env, session, `Verbindung funktioniert${who}.${extra}`);
  } catch (e) {
    const msg =
      e instanceof SessionExpiredError
        ? "Google hat die Cookies nicht akzeptiert. Ist der Wert vollständig und bist du im Browser noch bei gemini.google.com angemeldet? Stimmt der Konto-Index?"
        : `Fehler: ${(e as Error).message}`;
    if (action === "check") {
      session.lastCheckOk = false;
      session.lastError = (e as Error).message;
      session.lastCheckAt = new Date().toISOString();
      await saveSession(env, session);
    }
    return page(env, action === "check" ? session : null, msg, false);
  }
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
  code { background: #8882; padding: .1rem .3rem; border-radius: 4px; }
</style></head>
<body>
<h1>Gemini-Connector</h1>
<p>Dieser Connector bedient den Gemini-Chat mit deinem angemeldeten Google-Konto. Er hält die Session automatisch warm; nur wenn Google sie beendet, müssen die Cookies hier erneuert werden.</p>
${banner}
${status}

<form method="post">
  <label for="cookie">Cookie-Wert von gemini.google.com</label>
  <textarea id="cookie" name="cookie" placeholder="__Secure-1PSID=...; __Secure-1PSIDTS=...; __Secure-1PSIDCC=...; ..." required></textarea>
  <label for="account_index">Konto-Index (bei mehreren Google-Logins im Browser; sonst 0)</label>
  <input id="account_index" name="account_index" type="number" min="0" max="9" value="${session?.accountIndex ?? 0}">
  <p>
    <button type="submit" name="action" value="save">Speichern &amp; prüfen</button>
    <button type="submit" name="action" value="check" class="sec">Nur prüfen</button>
  </p>
</form>

<details>
  <summary>Wie komme ich an den Cookie-Wert?</summary>
  <ol>
    <li>Im Browser bei <code>gemini.google.com</code> mit dem HM-Google-Konto anmelden.</li>
    <li>Entwicklertools öffnen (F12) → Reiter <b>Network</b>/<b>Netzwerk</b>.</li>
    <li>Die Seite neu laden, den ersten Request auf <code>gemini.google.com</code> anklicken.</li>
    <li>Unter <b>Request Headers</b> die Zeile <code>Cookie:</code> suchen, den ganzen Wert kopieren und oben einfügen.</li>
    <li>Alternativ eine Cookie-Export-Erweiterung nutzen; JSON- oder <code>cookies.txt</code>-Format wird auch erkannt.</li>
  </ol>
  <p>Wichtig ist, dass <code>__Secure-1PSID</code> dabei ist. Bist du im Browser mit mehreren Google-Konten angemeldet, steht der Index in der URL (<code>gemini.google.com/u/<b>1</b>/app</code>) – diese Zahl oben eintragen.</p>
</details>
</body></html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
