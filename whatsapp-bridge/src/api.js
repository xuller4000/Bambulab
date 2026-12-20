import http from 'node:http';
import crypto from 'node:crypto';

function safeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 64 * 1024) {
        reject(new Error('Body zu groß'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export function startApi({ cfg, store, getSock, log }) {
  const send = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/health') return send(res, 200, { ok: true, connected: !!getSock()?.user });

      const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!safeEqual(auth, cfg.apiToken)) return send(res, 401, { error: 'unauthorized' });

      const sock = getSock();
      if (!sock?.user) return send(res, 503, { error: 'WhatsApp nicht verbunden' });

      if (req.method === 'GET' && url.pathname === '/groups') {
        const groups = await sock.groupFetchAllParticipating();
        return send(res, 200, Object.values(groups).map((g) => ({ id: g.id, subject: g.subject, size: g.participants.length })));
      }

      if (req.method === 'GET' && url.pathname === '/messages') {
        const chat = url.searchParams.get('chat');
        if (!chat) return send(res, 400, { error: 'chat fehlt' });
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 500);
        return send(res, 200, store.recent(chat, limit));
      }

      if (req.method === 'POST' && url.pathname === '/send') {
        const { chat, text } = await readJson(req);
        if (!chat || !text) return send(res, 400, { error: 'chat und text nötig' });
        const sent = await sock.sendMessage(chat, { text: String(text) });
        return send(res, 200, { id: sent?.key?.id });
      }

      send(res, 404, { error: 'not found' });
    } catch (e) {
      log.error({ err: e }, 'API-Fehler');
      send(res, 500, { error: 'interner Fehler' });
    }
  });

  server.listen(cfg.port, cfg.host, () => log.info(`API auf http://${cfg.host}:${cfg.port}`));
  return server;
}
