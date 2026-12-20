const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  const apiToken = env.API_TOKEN ?? '';
  if (apiToken.length < 16) {
    throw new Error('API_TOKEN fehlt oder ist zu kurz (mindestens 16 Zeichen).');
  }
  return {
    apiToken,
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 8787),
    dataDir: env.DATA_DIR ?? './data',
    // Telefonnummer nur mit Ziffern und Landesvorwahl, z. B. 4915112345678. Ohne: QR-Code im Log.
    pairingNumber: (env.PAIRING_NUMBER ?? '').replace(/\D/g, ''),
    // Namen, auf die der Bot hört, zusätzlich zur echten @-Markierung
    botNames: list(env.BOT_NAMES),
    // Leer = alle Chats. Sonst nur diese Gruppen-JIDs (123456@g.us) dürfen den Bot auslösen.
    allowedChats: list(env.ALLOWED_CHATS),
    cooldownMs: Number(env.COOLDOWN_SECONDS ?? 5) * 1000,
    contextMessages: Number(env.CONTEXT_MESSAGES ?? 20),
    anthropicKey: env.ANTHROPIC_API_KEY ?? '',
    model: env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5',
    systemPrompt:
      env.SYSTEM_PROMPT ??
      'Du antwortest in einer WhatsApp-Gruppe. Kurz, direkt, auf Deutsch, außer jemand schreibt in einer anderen Sprache. Kein Markdown, keine Aufzählungen.',
    webhookUrl: env.MENTION_WEBHOOK_URL ?? '',
    webhookSecret: env.MENTION_WEBHOOK_SECRET ?? '',
  };
}
