import { LineSocket, MailError, type Security } from "./transport";
import { decodeMailbox, encodeMailbox } from "./utf7";

export type ImapVal = string | null | Uint8Array | ImapVal[];
type Part = string | Uint8Array;

export interface ServerConfig {
  host: string;
  port: number;
  security: Security;
  user: string;
  password: string;
}

export interface Folder {
  name: string; // decoded, as shown to people
  raw: string; // as the server spells it
  flags: string[];
  delimiter: string | null;
}

interface RawResponse {
  text: string; // literals replaced by \u0000
  literals: Uint8Array[];
}

const enc = new TextEncoder();

/** Parser for one IMAP response line; literals are passed in separately. */
class Parser {
  pos = 0;
  private lit = 0;
  constructor(private readonly s: string, private readonly literals: Uint8Array[]) {}

  done(): boolean {
    this.skipSpaces();
    return this.pos >= this.s.length;
  }

  private skipSpaces() {
    while (this.s[this.pos] === " ") this.pos++;
  }

  value(): ImapVal {
    this.skipSpaces();
    const c = this.s[this.pos];
    if (c === "(") {
      this.pos++;
      const list: ImapVal[] = [];
      for (;;) {
        this.skipSpaces();
        if (this.pos >= this.s.length) return list;
        if (this.s[this.pos] === ")") {
          this.pos++;
          return list;
        }
        list.push(this.value());
      }
    }
    if (c === '"') {
      this.pos++;
      let out = "";
      while (this.pos < this.s.length && this.s[this.pos] !== '"') {
        if (this.s[this.pos] === "\\") this.pos++;
        out += this.s[this.pos++] ?? "";
      }
      this.pos++;
      return out;
    }
    if (c === "\u0000") {
      this.pos++;
      return this.literals[this.lit++] ?? new Uint8Array(0);
    }
    // Atom; a section like BODY[HEADER.FIELDS (FROM TO)]<0> stays one token.
    const start = this.pos;
    let depth = 0;
    while (this.pos < this.s.length) {
      const ch = this.s[this.pos];
      if (ch === "[") depth++;
      else if (ch === "]") depth--;
      else if (depth <= 0 && (ch === " " || ch === "(" || ch === ")")) break;
      this.pos++;
    }
    const atom = this.s.slice(start, this.pos);
    return atom.toUpperCase() === "NIL" ? null : atom;
  }

  rest(): ImapVal[] {
    const out: ImapVal[] = [];
    while (!this.done()) out.push(this.value());
    return out;
  }
}

export const asString = (v: ImapVal | undefined): string =>
  v instanceof Uint8Array ? new TextDecoder().decode(v) : typeof v === "string" ? v : "";

function quote(s: string): Part {
  // Non-ASCII or line breaks go as a literal, everything else as a quoted string.
  if (/[^\x20-\x7e]/.test(s)) return enc.encode(s);
  return '"' + s.replace(/[\\"]/g, "\\$&") + '"';
}

export class ImapClient {
  private tagNo = 0;
  capabilities = new Set<string>();
  private folderCache?: Folder[];

  private constructor(private readonly sock: LineSocket) {}

  static async connect(cfg: ServerConfig): Promise<ImapClient> {
    const sock = await LineSocket.open(cfg.host, cfg.port, cfg.security, "IMAP");
    const client = new ImapClient(sock);
    try {
      const greeting = await client.readResponse();
      if (!/^\* (OK|PREAUTH)/i.test(greeting.text)) throw new MailError(`IMAP: unerwartete Begrüßung: ${greeting.text}`);
      if (cfg.security === "starttls") {
        await client.command(["STARTTLS"]);
        sock.upgradeTls();
      }
      if (!/^\* PREAUTH/i.test(greeting.text)) {
        try {
          await client.command(["LOGIN ", quote(cfg.user), " ", quote(cfg.password)]);
        } catch (e) {
          throw new MailError(
            `IMAP-Anmeldung abgelehnt (${e instanceof Error ? e.message : e}). Benutzername und Passwort prüfen; bei T-Online ist das das E-Mail-Passwort aus dem E-Mail-Center, nicht das Login-Passwort.`,
          );
        }
      }
      await client.loadCapabilities();
      return client;
    } catch (e) {
      sock.close();
      throw e;
    }
  }

  private async loadCapabilities() {
    const { untagged } = await this.command(["CAPABILITY"]);
    for (const r of untagged) {
      const m = r.text.match(/^\* CAPABILITY (.*)$/i);
      if (m) for (const c of m[1].split(" ")) this.capabilities.add(c.toUpperCase());
    }
  }

  private async readResponse(): Promise<RawResponse> {
    let text = "";
    const literals: Uint8Array[] = [];
    for (;;) {
      const line = await this.sock.readLine();
      const m = line.match(/\{(\d+)\+?\}$/);
      if (!m) return { text: text + line, literals };
      text += line.slice(0, -m[0].length) + "\u0000";
      literals.push(await this.sock.readBytes(Number(m[1])));
    }
  }

  /** Runs one command. Uint8Array parts are sent as literals. Throws on NO/BAD. */
  async command(parts: Part[]): Promise<{ untagged: RawResponse[]; text: string }> {
    const tag = `A${++this.tagNo}`;
    const untagged: RawResponse[] = [];
    const literalPlus = this.capabilities.has("LITERAL+");
    let line = tag + " ";
    const finish = async (): Promise<{ untagged: RawResponse[]; text: string }> => {
      for (;;) {
        const r = await this.readResponse();
        if (r.text.startsWith(tag + " ")) {
          const rest = r.text.slice(tag.length + 1);
          if (/^OK/i.test(rest)) return { untagged, text: rest };
          throw new MailError(rest.replace(/^(NO|BAD)\s*/i, "").replace(/^\[[^\]]*\]\s*/, "") || rest);
        }
        untagged.push(r);
      }
    };
    for (const p of parts) {
      if (typeof p === "string") {
        line += p;
        continue;
      }
      await this.sock.write(line + `{${p.length}${literalPlus ? "+" : ""}}\r\n`);
      line = "";
      if (!literalPlus) {
        // Wait for the continuation request before sending the literal.
        for (;;) {
          const r = await this.readResponse();
          if (r.text.startsWith("+")) break;
          if (r.text.startsWith(tag + " ")) throw new MailError(r.text.slice(tag.length + 1));
          untagged.push(r);
        }
      }
      await this.sock.write(p);
    }
    await this.sock.write(line + "\r\n");
    return finish();
  }

  async listFolders(): Promise<Folder[]> {
    if (this.folderCache) return this.folderCache;
    const { untagged } = await this.command(['LIST "" "*"']);
    const folders: Folder[] = [];
    for (const r of untagged) {
      const m = r.text.match(/^\* LIST /i);
      if (!m) continue;
      const p = new Parser(r.text.slice(m[0].length), r.literals);
      const flags = p.value();
      const delim = p.value();
      const raw = asString(p.value());
      folders.push({
        raw,
        name: decodeMailbox(raw),
        flags: Array.isArray(flags) ? flags.map((f) => asString(f)) : [],
        delimiter: typeof delim === "string" ? delim : null,
      });
    }
    this.folderCache = folders;
    return folders;
  }

  async status(raw: string): Promise<{ messages: number; unseen: number }> {
    const { untagged } = await this.command(["STATUS ", quote(raw), " (MESSAGES UNSEEN)"]);
    const out = { messages: 0, unseen: 0 };
    for (const r of untagged) {
      const m = r.text.match(/^\* STATUS /i);
      if (!m) continue;
      const p = new Parser(r.text.slice(m[0].length), r.literals);
      p.value();
      const items = p.value();
      if (Array.isArray(items)) {
        for (let i = 0; i + 1 < items.length; i += 2) {
          const k = asString(items[i]).toUpperCase();
          if (k === "MESSAGES") out.messages = Number(asString(items[i + 1]));
          if (k === "UNSEEN") out.unseen = Number(asString(items[i + 1]));
        }
      }
    }
    return out;
  }

  async select(raw: string, readOnly: boolean): Promise<{ exists: number }> {
    const { untagged } = await this.command([readOnly ? "EXAMINE " : "SELECT ", quote(raw)]);
    let exists = 0;
    for (const r of untagged) {
      const m = r.text.match(/^\* (\d+) EXISTS/i);
      if (m) exists = Number(m[1]);
    }
    return { exists };
  }

  /** UID SEARCH; criteria are already IMAP syntax, strings inside them via searchString(). */
  async search(criteria: Part[]): Promise<number[]> {
    const needsCharset = criteria.some((c) => c instanceof Uint8Array);
    const { untagged } = await this.command(["UID SEARCH ", ...(needsCharset ? ["CHARSET UTF-8 "] : []), ...criteria]);
    const uids: number[] = [];
    for (const r of untagged) {
      const m = r.text.match(/^\* SEARCH\s*(.*)$/i);
      if (m) for (const n of m[1].trim().split(/\s+/)) if (/^\d+$/.test(n)) uids.push(Number(n));
    }
    return uids;
  }

  /** UID FETCH; returns one map per message, keys uppercased (BODY[...] keys as the server sent them). */
  async fetch(uids: number[], items: string): Promise<Map<string, ImapVal>[]> {
    if (uids.length === 0) return [];
    const { untagged } = await this.command([`UID FETCH ${uids.join(",")} (${items})`]);
    const out: Map<string, ImapVal>[] = [];
    for (const r of untagged) {
      const m = r.text.match(/^\* \d+ FETCH /i);
      if (!m) continue;
      const list = new Parser(r.text.slice(m[0].length), r.literals).value();
      if (!Array.isArray(list)) continue;
      const map = new Map<string, ImapVal>();
      for (let i = 0; i + 1 < list.length; i += 2) map.set(asString(list[i]).toUpperCase(), list[i + 1]);
      out.push(map);
    }
    return out;
  }

  async store(uids: number[], op: "+FLAGS" | "-FLAGS", flags: string[]): Promise<void> {
    if (uids.length) await this.command([`UID STORE ${uids.join(",")} ${op}.SILENT (${flags.join(" ")})`]);
  }

  async move(uids: number[], targetRaw: string): Promise<void> {
    if (!uids.length) return;
    const set = uids.join(",");
    if (this.capabilities.has("MOVE")) {
      await this.command([`UID MOVE ${set} `, quote(targetRaw)]);
      return;
    }
    await this.command([`UID COPY ${set} `, quote(targetRaw)]);
    await this.store(uids, "+FLAGS", ["\\Deleted"]);
    await this.command([this.capabilities.has("UIDPLUS") ? `UID EXPUNGE ${set}` : "EXPUNGE"]);
  }

  async append(raw: string, flags: string[], message: Uint8Array): Promise<void> {
    await this.command(["APPEND ", quote(raw), ` (${flags.join(" ")}) `, message]);
  }

  async logout(): Promise<void> {
    try {
      await this.command(["LOGOUT"]);
    } catch {
      /* the server may close before answering */
    }
    this.sock.close();
  }
}

/** A search string argument (quoted, or a literal when non-ASCII). */
export const searchString = quote;

export { encodeMailbox };
