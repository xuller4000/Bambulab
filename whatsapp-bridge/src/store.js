import fs from 'node:fs';
import path from 'node:path';

const MAX_PER_CHAT = 500;

export class MessageStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'messages.json');
    this.chats = new Map();
    this.dirty = false;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(raw)) this.chats.set(k, v);
    } catch {
      /* erster Start */
    }
  }

  add(chat, msg) {
    const arr = this.chats.get(chat) ?? [];
    if (arr.some((m) => m.id === msg.id)) return;
    arr.push(msg);
    if (arr.length > MAX_PER_CHAT) arr.splice(0, arr.length - MAX_PER_CHAT);
    this.chats.set(chat, arr);
    this.dirty = true;
  }

  recent(chat, n = 20) {
    return (this.chats.get(chat) ?? []).slice(-n);
  }

  flush() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.chats)));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }
}
