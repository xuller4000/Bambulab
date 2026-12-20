import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { loadConfig } from './config.js';
import { bareJid, extractText, isAddressed, stripAddress } from './mention.js';
import { MessageStore } from './store.js';
import { respond } from './responder.js';
import { startApi } from './api.js';

const cfg = loadConfig();
const log = pino({ level: process.env.LOG_LEVEL ?? 'info' });
const store = new MessageStore(cfg.dataDir);
setInterval(() => store.flush(), 30_000).unref();

let sock = null;
const lastReply = new Map(); // chat -> Zeitstempel, gegen Antwortschleifen und Spam

startApi({ cfg, store, getSock: () => sock, log });

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(cfg.dataDir, 'auth'));
  const { version } = await fetchLatestBaileysVersion();
  const quiet = pino({ level: 'silent' });

  sock = makeWASocket({
    version,
    logger: quiet,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, quiet) },
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  if (!state.creds.registered && cfg.pairingNumber) {
    // Kurz warten, bis der Socket bereit ist, dann Kopplungscode anfordern
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(cfg.pairingNumber);
        log.warn(`Kopplungscode: ${code}  (WhatsApp > Verknüpfte Geräte > Mit Telefonnummer verknüpfen)`);
      } catch (e) {
        log.error({ err: e }, 'Kopplungscode fehlgeschlagen');
      }
    }, 3000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && !cfg.pairingNumber) {
      log.warn('QR-Code scannen: WhatsApp > Verknüpfte Geräte > Gerät hinzufügen');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') log.info(`verbunden als ${sock.user?.id}`);
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log.error('Abgemeldet. Ordner data/auth löschen und neu koppeln.');
        process.exit(1);
      }
      log.warn(`Verbindung weg (${code}), neuer Versuch in 5 s`);
      setTimeout(connect, 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try {
        await handle(m);
      } catch (e) {
        log.error({ err: e }, 'Nachricht nicht verarbeitet');
      }
    }
  });
}

async function handle(m) {
  const chat = m.key.remoteJid;
  if (!chat || chat === 'status@broadcast' || !m.message) return;

  const content = normalizeMessageContent(m.message);
  const text = extractText(content);
  const sender = bareJid(m.key.participant ?? (m.key.fromMe ? sock.user.id : chat));

  store.add(chat, {
    id: m.key.id,
    ts: Number(m.messageTimestamp ?? Date.now() / 1000),
    sender,
    name: m.pushName ?? '',
    fromMe: !!m.key.fromMe,
    text,
  });

  if (m.key.fromMe || !text) return;
  if (cfg.allowedChats.length && !cfg.allowedChats.includes(chat)) return;

  const ownJids = [sock.user?.id, sock.user?.lid];
  const how = isAddressed({ content, ownJids, names: cfg.botNames });
  if (!how) return;

  const now = Date.now();
  if (now - (lastReply.get(chat) ?? 0) < cfg.cooldownMs) return;
  lastReply.set(chat, now);

  const question = stripAddress(text, { ownJids, names: cfg.botNames }) || text;
  const history = store.recent(chat, cfg.contextMessages);
  log.info({ chat, how, from: m.pushName }, 'angesprochen');

  await sock.sendPresenceUpdate('composing', chat).catch(() => {});
  const reply = await respond(cfg, {
    chat,
    how,
    asker: m.pushName || sender,
    question,
    history,
    message: { id: m.key.id, text },
  });
  await sock.sendPresenceUpdate('paused', chat).catch(() => {});
  if (!reply) return;

  const sent = await sock.sendMessage(chat, { text: reply }, { quoted: m });
  // eigene Antwort auch im Verlauf festhalten
  store.add(chat, {
    id: sent?.key?.id ?? `own-${now}`,
    ts: Math.floor(Date.now() / 1000),
    sender: bareJid(sock.user.id),
    name: 'Bot',
    fromMe: true,
    text: reply,
  });
}

process.on('SIGINT', () => { store.flush(); process.exit(0); });
process.on('SIGTERM', () => { store.flush(); process.exit(0); });

fs.mkdirSync(cfg.dataDir, { recursive: true });
connect().catch((e) => {
  log.error({ err: e }, 'Start fehlgeschlagen');
  process.exit(1);
});
