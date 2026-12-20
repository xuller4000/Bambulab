// Holt die Antwort auf eine Markierung: direkt von der Anthropic API oder über einen Webhook.

function transcript(history) {
  return history.map((m) => `${m.name || m.sender}: ${m.text}`).join('\n');
}

async function viaAnthropic(cfg, { question, history, asker }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': cfg.anthropicKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 600,
      system: cfg.systemPrompt,
      messages: [
        {
          role: 'user',
          content: `Bisheriger Verlauf der Gruppe:\n${transcript(history)}\n\n${asker} fragt dich: ${question}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.content?.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() ?? '';
}

async function viaWebhook(cfg, payload) {
  const headers = { 'content-type': 'application/json' };
  if (cfg.webhookSecret) headers.authorization = `Bearer ${cfg.webhookSecret}`;
  const res = await fetch(cfg.webhookUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Webhook ${res.status}`);
  const data = await res.json().catch(() => ({}));
  return (data.reply ?? '').toString().trim();
}

/** Gibt Antworttext zurück, oder '' wenn nichts gesendet werden soll. */
export async function respond(cfg, payload) {
  if (cfg.anthropicKey) return viaAnthropic(cfg, payload);
  if (cfg.webhookUrl) return viaWebhook(cfg, payload);
  return '';
}
