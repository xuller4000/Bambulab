import test from 'node:test';
import assert from 'node:assert/strict';
import { bareJid, isAddressed, stripAddress } from '../src/mention.js';

const own = ['4915112345678:7@s.whatsapp.net', '99887766:7@lid'];
const withMention = (jids, text = 'hi') => ({
  extendedTextMessage: { text, contextInfo: { mentionedJid: jids } },
});

test('bareJid entfernt Geräte-Suffix', () => {
  assert.equal(bareJid('4915112345678:7@s.whatsapp.net'), '4915112345678@s.whatsapp.net');
  assert.equal(bareJid('123@g.us'), '123@g.us');
});

test('Markierung über Telefon-JID und LID', () => {
  assert.equal(isAddressed({ content: withMention(['4915112345678@s.whatsapp.net']), ownJids: own }), 'mention');
  assert.equal(isAddressed({ content: withMention(['99887766@lid']), ownJids: own }), 'mention');
  assert.equal(isAddressed({ content: withMention(['111@s.whatsapp.net']), ownJids: own }), null);
});

test('Antwort auf eine Bot-Nachricht', () => {
  const content = { extendedTextMessage: { text: 'ok', contextInfo: { participant: '99887766@lid' } } };
  assert.equal(isAddressed({ content, ownJids: own }), 'reply');
});

test('Name im Text, nur als ganzes Wort', () => {
  const c = (t) => ({ conversation: t });
  assert.equal(isAddressed({ content: c('hey @Claude, kurze Frage'), ownJids: own, names: ['claude'] }), 'name');
  assert.equal(isAddressed({ content: c('Claudette ist da'), ownJids: own, names: ['claude'] }), null);
});

test('stripAddress räumt Markierung und Namen weg', () => {
  const out = stripAddress('@4915112345678 was kostet das?', { ownJids: own });
  assert.equal(out, 'was kostet das?');
  assert.equal(stripAddress('Claude, wie spät?', { ownJids: own, names: ['claude'] }), ', wie spät?');
});
