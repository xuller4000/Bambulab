export interface Env {
  CONNECTOR_SECRET: string;
  GEMINI_KV: KVNamespace;
  KEEPALIVE: DurableObjectNamespace<import("./index").KeepAlive>;
  TIMEZONE?: string;
}

/** What the connector keeps in KV under "session". */
export interface Session {
  cookies: Record<string, string>;
  /** Index of the Google account in the browser (the N in /u/N/). 0 for a single login. */
  accountIndex: number;
  updatedAt: string;
  email?: string;
  lastCheckAt?: string;
  lastCheckOk?: boolean;
  lastError?: string;
  lastRotateAt?: string;
}

const KV_SESSION = "session";

export class SessionExpiredError extends Error {
  constructor(message = "Die Google-Session ist abgelaufen oder ungültig.") {
    super(message);
  }
}

export async function loadSession(env: Env): Promise<Session | null> {
  return env.GEMINI_KV.get<Session>(KV_SESSION, "json");
}

export async function saveSession(env: Env, s: Session): Promise<void> {
  await env.GEMINI_KV.put(KV_SESSION, JSON.stringify(s));
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/**
 * Accepts what people actually paste: the value of a Cookie request header (with or
 * without "Cookie:"), a JSON export from a cookie extension, or a Netscape cookies.txt.
 */
export function parseCookieInput(raw: string): Record<string, string> {
  const input = raw.trim();
  const jar: Record<string, string> = {};

  if (input.startsWith("[") || input.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error("Das sieht nach JSON aus, lässt sich aber nicht lesen.");
    }
    const list = Array.isArray(data) ? data : [data];
    for (const c of list) {
      if (c && typeof c === "object" && "name" in c && "value" in c) {
        const domain = String((c as { domain?: string }).domain ?? "google.com");
        if (/(^|\.)google\.com$/i.test(domain.replace(/^\./, ""))) {
          jar[String(c.name)] = String(c.value);
        }
      } else if (c && typeof c === "object") {
        // {"__Secure-1PSID": "...", ...}
        for (const [k, v] of Object.entries(c)) if (typeof v === "string") jar[k] = v;
      }
    }
  } else if (/\t/.test(input) && /google\.com\t/.test(input)) {
    for (const line of input.split(/\r?\n/)) {
      if (!line || (line.startsWith("#") && !line.startsWith("#HttpOnly_"))) continue;
      const f = line.split("\t");
      if (f.length < 7) continue;
      if (!/google\.com$/i.test(f[0])) continue;
      jar[f[5]] = f[6].trim();
    }
  } else {
    const header = input.replace(/^cookie:\s*/i, "").replace(/\r?\n/g, " ");
    for (const part of header.split(";")) {
      const i = part.indexOf("=");
      if (i <= 0) continue;
      jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
  }

  if (!jar["__Secure-1PSID"]) {
    throw new Error(
      "Das Cookie __Secure-1PSID fehlt. Bitte den kompletten Cookie-Header des Requests an gemini.google.com kopieren.",
    );
  }
  return jar;
}

/** Applies Set-Cookie headers of a Google response to the jar. Returns true if anything changed. */
export function absorbCookies(
  cookies: Record<string, string>,
  res: Response,
  opts: { domain?: string; strict?: boolean } = {},
): boolean {
  const allowed = (opts.domain ?? "google.com").toLowerCase();
  const strict = opts.strict ?? allowed === "google.com";
  const setCookies: string[] = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  let changed = false;
  for (const sc of setCookies) {
    const [first, ...attrs] = sc.split(";");
    const i = first.indexOf("=");
    if (i <= 0) continue;
    const name = first.slice(0, i).trim();
    const value = first.slice(i + 1).trim();

    const domainAttr = attrs.find((a) => /^\s*domain=/i.test(a));
    if (domainAttr) {
      const domain = domainAttr.split("=")[1].trim().replace(/^\./, "").toLowerCase();
      if (domain !== allowed && !domain.endsWith(`.${allowed}`) && !allowed.endsWith(`.${domain}`)) continue;
    }

    const expired = attrs.some((a) => {
      const [k, v = ""] = a.split("=").map((s) => s.trim());
      if (/^max-age$/i.test(k)) return Number(v) <= 0;
      if (/^expires$/i.test(k)) {
        const t = Date.parse(v);
        return !Number.isNaN(t) && t < Date.now();
      }
      return false;
    });

    if (expired || !value || value === "EXPIRED") {
      if (name in cookies) {
        // Google never deletes the main session cookie on a valid session.
        if (strict && name === "__Secure-1PSID") throw new SessionExpiredError();
        delete cookies[name];
        changed = true;
      }
      continue;
    }
    if (cookies[name] !== value) {
      cookies[name] = value;
      changed = true;
    }
  }
  return changed;
}

/** Cookies a logged-in browser sends to gemini.google.com; without most of them Google redirects to the login. */
export const EXPECTED_COOKIES = ["__Secure-1PSID", "__Secure-1PSIDTS", "SID", "HSID", "SSID", "APISID", "SAPISID"];

export function missingCookies(cookies: Record<string, string>): string[] {
  return EXPECTED_COOKIES.filter((n) => !(n in cookies));
}

/** "3 Cookies (NID, ...)": names only, never values. */
export function describeCookies(cookies: Record<string, string>): string {
  const names = Object.keys(cookies).sort();
  return `${names.length} Cookies (${names.join(", ")})`;
}

/** Short, non-reversible id of the session cookie, to tell sessions apart on the setup page. */
export async function sessionFingerprint(cookies: Record<string, string>): Promise<string | null> {
  const v = cookies["__Secure-1PSID"];
  if (!v) return null;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
  return [...hash.subarray(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
