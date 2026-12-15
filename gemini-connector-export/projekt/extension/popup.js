/* Reads the cookies the browser sends to gemini.google.com (HttpOnly ones included,
   which only an extension can see), shows them and hands them to the own connector. */
const $ = (id) => document.getElementById(id);
let header = "";
let shown = false;

function msg(text, ok) {
  const m = $("msg");
  m.textContent = text;
  m.className = "msg " + (ok ? "ok" : "bad");
}

/** Accepts .../<secret>/setup, .../<secret>/mcp or .../<secret> and returns .../<secret>. */
function baseUrl() {
  const raw = $("url").value.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const parts = u.pathname.split("/").filter(Boolean);
    if (!parts.length) return null;
    return `${u.origin}/${parts[0]}`;
  } catch {
    return null;
  }
}

function render() {
  $("out").value = header ? (shown ? header : header.replace(/=([^;]{6})[^;]*/g, "=$1…")) : "";
  $("toggle").textContent = shown ? "Verbergen" : "Anzeigen";
}

async function loadStatus() {
  const base = baseUrl();
  if (!base) {
    $("status").textContent = "Connector-URL eintragen.";
    return;
  }
  try {
    const r = await fetch(`${base}/api/status`, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = await r.json();
    if (!s.configured) $("status").textContent = "Connector: noch keine Cookies hinterlegt.";
    else
      $("status").textContent =
        `Connector: ${s.ok ? "Session aktiv" : "Session-Problem"}` +
        (s.email ? ` · ${s.email}` : "") +
        (s.lastError && !s.ok ? ` · ${s.lastError}` : "");
  } catch (e) {
    $("status").textContent = `Connector nicht erreichbar (${e.message}). URL prüfen.`;
  }
}

async function readCookies() {
  const idx = Number($("idx").value) || 0;
  const url = idx > 0 ? `https://gemini.google.com/u/${idx}/app` : "https://gemini.google.com/app";
  const cookies = await chrome.cookies.getAll({ url });
  header = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const has = (n) => cookies.some((c) => c.name === n);
  render();
  $("info").textContent =
    `${cookies.length} Cookies · __Secure-1PSID ${has("__Secure-1PSID") ? "✓" : "fehlt"} · __Secure-1PSIDTS ${has("__Secure-1PSIDTS") ? "✓" : "fehlt"}`;
  const ok = has("__Secure-1PSID");
  $("send").disabled = !ok;
  $("copy").disabled = !header;
  $("toggle").disabled = !header;
  if (!ok) msg("Kein __Secure-1PSID gefunden. Bist du in diesem Browserprofil bei gemini.google.com angemeldet?", false);
  else $("msg").className = "msg";
}

async function send() {
  const base = baseUrl();
  if (!base) return msg("Erst die Connector-URL eintragen.", false);
  $("send").disabled = true;
  msg("Wird übertragen und geprüft …", true);
  try {
    const r = await fetch(`${base}/api/cookie`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cookie: header, accountIndex: Number($("idx").value) || 0 }),
    });
    const res = await r.json().catch(() => ({}));
    if (r.ok && res.ok) {
      msg(`Gespeichert. Gemini antwortet${res.email ? ` als ${res.email}` : ""}.`, true);
      loadStatus();
    } else {
      msg(res.error || `Fehler (HTTP ${r.status}).`, false);
    }
  } catch (e) {
    msg(`Connector nicht erreichbar: ${e.message}`, false);
  } finally {
    $("send").disabled = false;
  }
}

async function init() {
  const cfg = await fetch("config.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const saved = await chrome.storage.local.get(["url", "idx"]);
  $("url").value = saved.url || cfg.connectorUrl || "";
  $("idx").value = saved.idx ?? 0;

  // Opened on a Gemini tab of another account: take its index from the URL.
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const m = tab?.url?.match(/^https:\/\/gemini\.google\.com\/u\/(\d+)\//);
    if (m) $("idx").value = m[1];
  } catch {}

  $("url").addEventListener("change", () => {
    chrome.storage.local.set({ url: $("url").value.trim() });
    loadStatus();
  });
  $("idx").addEventListener("change", () => chrome.storage.local.set({ idx: Number($("idx").value) || 0 }));
  $("read").addEventListener("click", () => readCookies().catch((e) => msg(e.message, false)));
  $("send").addEventListener("click", send);
  $("toggle").addEventListener("click", () => { shown = !shown; render(); });
  $("copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(header);
    msg("In die Zwischenablage kopiert.", true);
  });

  loadStatus();
  readCookies().catch(() => {});
}

init();
