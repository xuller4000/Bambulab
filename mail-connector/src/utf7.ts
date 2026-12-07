// Modified UTF-7 for IMAP mailbox names (RFC 3501, 5.1.3), e.g. "Entw&APw-rfe" <-> "Entwürfe".

function toB64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\//g, ",");
}

export function encodeMailbox(name: string): string {
  let out = "";
  let pending: number[] = [];
  const flush = () => {
    if (pending.length) out += "&" + toB64(pending) + "-";
    pending = [];
  };
  for (const ch of name) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0x7e) {
      flush();
      out += ch === "&" ? "&-" : ch;
    } else {
      // UTF-16BE code units, surrogate pairs included.
      for (let i = 0; i < ch.length; i++) {
        const u = ch.charCodeAt(i);
        pending.push(u >> 8, u & 0xff);
      }
    }
  }
  flush();
  return out;
}

export function decodeMailbox(name: string): string {
  return name.replace(/&([^-]*)-/g, (_, b64: string) => {
    if (b64 === "") return "&";
    try {
      const bin = atob(b64.replace(/,/g, "/"));
      let s = "";
      for (let i = 0; i + 1 < bin.length; i += 2) s += String.fromCharCode((bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1));
      return s;
    } catch {
      return "&" + b64 + "-";
    }
  });
}
