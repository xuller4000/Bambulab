// Formatting for outgoing mail: Markdown or HTML in, styled HTML plus a plain-text alternative out.

export interface Style {
  font?: string;
  size?: string;
  color?: string;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const GENERIC = /\b(serif|sans-serif|monospace|cursive|system-ui)\b/i;
const SERIF = /times|georgia|garamond|cambria|palatino|book|serif/i;
const MONO = /courier|consolas|mono|menlo/i;

/** Checks and normalizes style values; throws on anything that could break out of a CSS declaration. */
export function normalizeStyle(s: Style): Style {
  const out: Style = {};
  if (s.font?.trim()) {
    const f = s.font.trim();
    if (!/^[\p{L}\p{N} ,'"-]{1,100}$/u.test(f)) throw new Error(`Ungültige Schriftart: ${f}`);
    const family = f
      .split(",")
      .map((x) => x.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean)
      .map((x) => (GENERIC.test(x) && !x.includes(" ") ? x : `'${x}'`))
      .join(", ");
    out.font = GENERIC.test(f) ? family : `${family}, ${MONO.test(f) ? "monospace" : SERIF.test(f) && !/sans/i.test(f) ? "serif" : "sans-serif"}`;
  }
  if (s.size !== undefined && String(s.size).trim()) {
    const v = String(s.size).trim().toLowerCase();
    const m = v.match(/^(\d{1,2}(?:\.\d)?)\s*(pt|px)?$/);
    if (!m || Number(m[1]) < 6 || Number(m[1]) > 48) throw new Error(`Ungültige Schriftgröße: ${v} (6 bis 48, pt oder px)`);
    out.size = `${m[1]}${m[2] ?? "pt"}`;
  }
  if (s.color?.trim()) {
    const c = s.color.trim();
    if (!/^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i.test(c)) throw new Error(`Ungültige Farbe: ${c}`);
    out.color = c;
  }
  return out;
}

function css(s: Style): string {
  return [s.font && `font-family:${s.font}`, s.size && `font-size:${s.size}`, s.color && `color:${s.color}`].filter(Boolean).join(";");
}

// Inline HTML that may stay inside Markdown: simple formatting and spans with a style.
const SAFE_TAG = /&lt;(\/?)(u|b|i|em|strong|s|del|mark|sub|sup|br|span|font|small|big)((?:\s+(?:style|color|size|face)=(?:&quot;[^&<>]*?&quot;|'[^'<>]*?'))*)\s*\/?&gt;/gi;

function inline(text: string): string {
  let s = escapeHtml(text);
  s = s.replace(SAFE_TAG, (_, close: string, tag: string, attrs: string) => `<${close}${tag}${attrs.replace(/&quot;/g, '"')}>`);
  const codes: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_, c: string) => `\u0001${codes.push(`<code style="font-family:monospace;background:#f2f2f2;padding:0 3px">${c}</code>`) - 1}\u0001`);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="$2">$2</a>');
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__(?=\S)([\s\S]*?\S)__/g, "<u>$1</u>");
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<s>$1</s>");
  s = s.replace(/==(?=\S)([\s\S]*?\S)==/g, '<mark style="background:#fff59d">$1</mark>');
  return s.replace(/\u0001(\d+)\u0001/g, (_, i: string) => codes[Number(i)]);
}

/** Small Markdown dialect: headings, lists, quotes, rules, **fett**, *kursiv*, __unterstrichen__, ~~durch~~, ==markiert==, `code`, Links. */
export function markdownToHtml(md: string, style: Style): string {
  const base = css(style);
  const st = (extra = "") => {
    const v = [base, extra].filter(Boolean).join(";");
    return v ? ` style="${v}"` : "";
  };
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p${st("margin:0 0 1em 0")}>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}${st("margin:0 0 1em 0;padding-left:1.5em")}>${list.items.map((i) => `<li${st()}>${inline(i)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote${st("margin:0 0 1em 0;padding-left:10px;border-left:3px solid #ccc;color:#555")}>${quote.map(inline).join("<br>")}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };
  for (const line of lines) {
    let m: RegExpMatchArray | null;
    if (!line.trim()) flushAll();
    else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flushAll();
      const sizes = ["1.4em", "1.2em", "1.05em"];
      out.push(`<p${st(`margin:0 0 0.6em 0;font-weight:bold;font-size:${sizes[m[1].length - 1]}`)}>${inline(m[2])}</p>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      out.push('<hr style="border:none;border-top:1px solid #ccc;margin:1em 0">');
    } else if ((m = line.match(/^\s*[-*•]\s+(.*)$/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara();
      flushQuote();
      const tag = /^\s*\d/.test(line) ? "ol" : "ul";
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(m[1]);
    } else if ((m = line.match(/^\s*>\s?(.*)$/))) {
      flushPara();
      flushList();
      quote.push(m[1]);
    } else {
      flushList();
      flushQuote();
      para.push(line);
    }
  }
  flushAll();
  return out.join("\n");
}

/** Wraps an HTML fragment into a full document with the base style. */
export function htmlDocument(fragment: string, style: Style): string {
  const clean = fragment.replace(/<(script|iframe|object|embed)[\s\S]*?<\/\1>/gi, "").replace(/\son\w+="[^"]*"/gi, "");
  const body = /<html[\s>]/i.test(clean) ? clean : `<div${css(style) ? ` style="${css(style)}"` : ""}>\n${clean}\n</div>`;
  if (/<html[\s>]/i.test(body)) return body;
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>\n<body style="margin:0;padding:0">\n${body}\n</body></html>`;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => {
      const t = text.replace(/<[^>]+>/g, "").trim();
      return t && !href.includes(t) ? `${t} (${href})` : href;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<hr[^>]*>/gi, "\n----\n")
    .replace(/<\/(p|div|tr|h[1-6]|li|table|blockquote|ul|ol)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plain-text version of Markdown: markers removed, numbering kept, links as "Text (URL)". */
export function markdownToText(md: string): string {
  const inlineText = (t: string) =>
    t
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, url: string) => (text === url ? url : `${text} (${url.replace(/^mailto:/, "")})`))
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "$1")
      .replace(/__(?=\S)([\s\S]*?\S)__/g, "$1")
      .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1$2")
      .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1$2")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
      .replace(/==(?=\S)([\s\S]*?\S)==/g, "$1")
      .replace(/`([^`]+)`/g, "$1");
  return md
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      let m: RegExpMatchArray | null;
      if ((m = line.match(/^#{1,3}\s+(.*)$/))) return inlineText(m[1]);
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return "----";
      if ((m = line.match(/^(\s*)[-*•]\s+(.*)$/))) return `${m[1]}- ${inlineText(m[2])}`;
      if ((m = line.match(/^(\s*)>\s?(.*)$/))) return `${m[1]}> ${inlineText(m[2])}`;
      return inlineText(line);
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
