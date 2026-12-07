import { addressParser } from "postal-mime";

export interface Mailbox {
  name: string;
  address: string;
}

const enc = new TextEncoder();

export function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Parses "Name <a@b.de>, c@d.de" or a list of such strings. Throws on anything that is not an address. */
export function parseAddresses(input: unknown): Mailbox[] {
  const parts = Array.isArray(input) ? input.map(String) : typeof input === "string" ? [input] : [];
  const out: Mailbox[] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    for (const a of addressParser(part, { flatten: true }) as Mailbox[]) {
      const address = (a.address ?? "").trim();
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
        throw new Error(`Keine gültige Mailadresse: "${a.address || a.name || part}"`);
      }
      out.push({ name: (a.name ?? "").trim(), address });
    }
  }
  return out;
}

/** RFC 2047 encoded words, split so that no word exceeds the line limit and no character is cut. */
function encodeWords(s: string): string {
  const words: string[] = [];
  let chunk = "";
  for (const ch of s) {
    if (enc.encode(chunk + ch).length > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(enc.encode(w))}?=`).join("\r\n ");
}

export function encodeHeaderText(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) && s.length < 900 ? s : encodeWords(s);
}

export function formatAddress(m: Mailbox): string {
  if (!m.name) return m.address;
  if (/[^\x20-\x7e]/.test(m.name)) return `${encodeWords(m.name)} <${m.address}>`;
  return `"${m.name.replace(/[\\"]/g, "\\$&")}" <${m.address}>`;
}

function formatList(list: Mailbox[]): string {
  return list.map(formatAddress).join(",\r\n ");
}

function rfc2822Date(d: Date): string {
  return d.toUTCString().replace(/GMT$/, "+0000");
}

export interface Draft {
  from: Mailbox;
  to: Mailbox[];
  cc: Mailbox[];
  bcc: Mailbox[];
  subject: string;
  body: string; // plain text
  html?: string; // full HTML document; with it the message becomes multipart/alternative
  inReplyTo?: string;
  references?: string;
}

function b64Lines(text: string): string {
  return base64(enc.encode(text)).replace(/.{76}/g, "$&\r\n");
}

/** Builds a UTF-8 message, plain text or text plus HTML. includeBcc only for the copy stored in Sent/Drafts. */
export function buildMessage(d: Draft, includeBcc: boolean): { raw: string; messageId: string } {
  const domain = d.from.address.split("@")[1] || "localhost";
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const headers = [
    `From: ${formatAddress(d.from)}`,
    d.to.length ? `To: ${formatList(d.to)}` : "",
    d.cc.length ? `Cc: ${formatList(d.cc)}` : "",
    includeBcc && d.bcc.length ? `Bcc: ${formatList(d.bcc)}` : "",
    `Subject: ${encodeHeaderText(d.subject)}`,
    `Date: ${rfc2822Date(new Date())}`,
    `Message-ID: ${messageId}`,
    d.inReplyTo ? `In-Reply-To: ${d.inReplyTo}` : "",
    d.references ? `References: ${d.references}` : "",
    "MIME-Version: 1.0",
  ].filter(Boolean);
  const text = d.body.replace(/\r?\n/g, "\r\n");
  if (!d.html) {
    headers.push("Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64");
    return { raw: headers.join("\r\n") + "\r\n\r\n" + b64Lines(text) + "\r\n", messageId };
  }
  const boundary = `=_alt_${crypto.randomUUID().replace(/-/g, "")}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  const part = (type: string, content: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64Lines(content)}\r\n`;
  const raw =
    headers.join("\r\n") +
    "\r\n\r\n" +
    part("text/plain", text) +
    part("text/html", d.html.replace(/\r?\n/g, "\r\n")) +
    `--${boundary}--\r\n`;
  return { raw, messageId };
}
