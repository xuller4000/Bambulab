// Reine Funktionen ohne Netzwerk, damit sie sich testen lassen.

/** "4915112345678:12@s.whatsapp.net" -> "4915112345678@s.whatsapp.net" */
export function bareJid(jid) {
  if (!jid) return '';
  return jid.replace(/:\d+@/, '@');
}

/** Text aus einem bereits normalisierten Nachrichteninhalt (normalizeMessageContent). */
export function extractText(content) {
  if (!content) return '';
  return (
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    ''
  );
}

export function contextInfoOf(content) {
  if (!content) return undefined;
  const key = Object.keys(content).find((k) => content[k]?.contextInfo);
  return key ? content[key].contextInfo : undefined;
}

/**
 * Wurde der Bot gemeint?
 * ownJids: eigene Kennungen (Telefon-JID und LID), names: Auslösewörter wie "claude".
 * Drei Wege: echte Markierung, Antwort auf eine Nachricht des Bots, Name im Text.
 */
export function isAddressed({ content, ownJids, names = [] }) {
  const own = new Set(ownJids.filter(Boolean).map(bareJid));
  const ctx = contextInfoOf(content);

  const mentioned = (ctx?.mentionedJid ?? []).map(bareJid);
  if (mentioned.some((j) => own.has(j))) return 'mention';

  if (ctx?.participant && own.has(bareJid(ctx.participant))) return 'reply';

  const text = extractText(content).toLowerCase();
  for (const n of names) {
    const needle = n.toLowerCase().replace(/^@/, '');
    if (!needle) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@?${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u');
    if (re.test(text)) return 'name';
  }
  return null;
}

/** Entfernt die Markierung (@4915...) und Auslösenamen aus dem Text, damit die KI nur die Frage sieht. */
export function stripAddress(text, { ownJids, names = [] }) {
  let out = text;
  for (const j of ownJids.filter(Boolean)) {
    const num = bareJid(j).split('@')[0];
    out = out.replaceAll(`@${num}`, '');
  }
  for (const n of names) {
    const needle = n.replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (needle) out = out.replace(new RegExp(`@?${needle}`, 'giu'), '');
  }
  return out.replace(/\s+/g, ' ').trim();
}
