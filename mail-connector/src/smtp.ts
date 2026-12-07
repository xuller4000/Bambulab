import { base64 } from "./compose";
import type { ServerConfig } from "./imap";
import { LineSocket, MailError } from "./transport";

const enc = new TextEncoder();

async function reply(sock: LineSocket): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  for (;;) {
    const line = await sock.readLine();
    lines.push(line.slice(4));
    if (line.length < 4 || line[3] !== "-") return { code: Number(line.slice(0, 3)), lines };
  }
}

async function expect(sock: LineSocket, cmd: string | null, ok: number[], what: string) {
  if (cmd !== null) await sock.write(cmd + "\r\n");
  const r = await reply(sock);
  if (!ok.includes(r.code)) throw new MailError(`SMTP ${what}: ${r.code} ${r.lines.join(" ")}`);
  return r;
}

/** Sends one message. rcpts are bare addresses (To, Cc and Bcc together). */
export async function sendMail(cfg: ServerConfig, from: string, rcpts: string[], raw: string): Promise<void> {
  const sock = await LineSocket.open(cfg.host, cfg.port, cfg.security, "SMTP");
  try {
    await expect(sock, null, [220], "Begrüßung");
    const helo = `EHLO ${from.split("@")[1] || "localhost"}`;
    let ehlo = await expect(sock, helo, [250], "EHLO");
    if (cfg.security === "starttls") {
      await expect(sock, "STARTTLS", [220], "STARTTLS");
      sock.upgradeTls();
      ehlo = await expect(sock, helo, [250], "EHLO");
    }
    const auth = ehlo.lines.find((l) => /^AUTH[ =]/i.test(l))?.toUpperCase() ?? "";
    try {
      if (auth.includes("PLAIN") || !auth.includes("LOGIN")) {
        await expect(sock, `AUTH PLAIN ${base64(enc.encode(`\0${cfg.user}\0${cfg.password}`))}`, [235], "Anmeldung");
      } else {
        await expect(sock, "AUTH LOGIN", [334], "Anmeldung");
        await expect(sock, base64(enc.encode(cfg.user)), [334], "Anmeldung");
        await expect(sock, base64(enc.encode(cfg.password)), [235], "Anmeldung");
      }
    } catch (e) {
      throw new MailError(`${e instanceof Error ? e.message : e}. Benutzername und Passwort prüfen (T-Online: E-Mail-Passwort).`);
    }
    await expect(sock, `MAIL FROM:<${from}>`, [250], "Absender");
    for (const r of rcpts) await expect(sock, `RCPT TO:<${r}>`, [250, 251], `Empfänger ${r}`);
    await expect(sock, "DATA", [354], "DATA");
    // Dot-stuffing: a line that starts with "." gets a second one.
    const data = raw.replace(/\r\n\./g, "\r\n..").replace(/^\./, "..");
    await sock.write(enc.encode(data.endsWith("\r\n") ? data : data + "\r\n"));
    await expect(sock, ".", [250], "Nachricht");
    await sock.write("QUIT\r\n");
  } finally {
    sock.close();
  }
}
