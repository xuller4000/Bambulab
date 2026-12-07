import { connect } from "cloudflare:sockets";

export type Security = "tls" | "starttls" | "plain";

const TIMEOUT_MS = 25_000;
const enc = new TextEncoder();

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export class MailError extends Error {}

/** TCP/TLS connection with line and byte-count reads, shared by IMAP and SMTP. */
export class LineSocket {
  private socket: Socket;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buf: Uint8Array = new Uint8Array(0);

  private constructor(socket: Socket, private readonly label: string) {
    this.socket = socket;
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  static async open(host: string, port: number, security: Security, label: string): Promise<LineSocket> {
    if (security === "plain" && !["localhost", "127.0.0.1", "::1"].includes(host)) {
      throw new MailError(`${label}: unverschlüsselte Verbindung ist nur zu localhost erlaubt.`);
    }
    const secureTransport = security === "tls" ? "on" : security === "starttls" ? "starttls" : "off";
    let socket: Socket;
    try {
      socket = connect({ hostname: host, port }, { secureTransport, allowHalfOpen: false });
      await withTimeout(socket.opened, `${label}: keine Verbindung zu ${host}:${port}`);
    } catch (e) {
      throw new MailError(`${label}: Verbindung zu ${host}:${port} fehlgeschlagen (${errText(e)}).`);
    }
    return new LineSocket(socket, label);
  }

  /** Upgrade a connection opened with security "starttls" after the server agreed. */
  upgradeTls(): void {
    this.reader.releaseLock();
    this.writer.releaseLock();
    this.socket = this.socket.startTls();
    this.reader = this.socket.readable.getReader();
    this.writer = this.socket.writable.getWriter();
    this.buf = new Uint8Array(0) as Uint8Array;
  }

  private async fill(): Promise<void> {
    const { value, done } = await withTimeout(this.reader.read(), `${this.label}: Server antwortet nicht`);
    if (done || !value) throw new MailError(`${this.label}: Server hat die Verbindung geschlossen.`);
    this.buf = concat(this.buf, value);
  }

  /** One line without its CRLF, as raw bytes. */
  async readLineBytes(): Promise<Uint8Array> {
    for (;;) {
      const i = this.buf.indexOf(10);
      if (i >= 0) {
        const end = i > 0 && this.buf[i - 1] === 13 ? i - 1 : i;
        const line = this.buf.slice(0, end);
        this.buf = this.buf.slice(i + 1);
        return line;
      }
      await this.fill();
    }
  }

  async readLine(): Promise<string> {
    return new TextDecoder().decode(await this.readLineBytes());
  }

  async readBytes(n: number): Promise<Uint8Array> {
    while (this.buf.length < n) await this.fill();
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  async write(data: string | Uint8Array): Promise<void> {
    await withTimeout(this.writer.write(typeof data === "string" ? enc.encode(data) : data), `${this.label}: Senden hängt`);
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      /* already closed */
    }
  }
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function withTimeout<T>(p: Promise<T>, msg: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MailError(`${msg} (Zeitüberschreitung).`)), TIMEOUT_MS);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
