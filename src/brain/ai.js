const TIMEOUT_MS = 12000;

export async function aiLine({ cfg, persona, speakerName, otherName, transcript }) {
  if (!cfg.ai.enabled) return null;

  const body = {
    model: cfg.ai.model,
    temperature: 0.95,
    max_tokens: 80,
    messages: [
      {
        role: 'system',
        content:
          `あなたはDiscordの雑談チャンネルにいる「${speakerName}」です。` +
          `性格: ${persona}。相手は「${otherName}」。` +
          '日本語の口語で、1行だけ、40文字以内。絵文字は0〜1個。' +
          '記号やMarkdown、名前の前置きは書かない。質問か相槌で終える。',
      },
      { role: 'user', content: `直近の会話:\n${transcript}\n\n次の一言だけ出力:` },
    ],
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${cfg.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.ai.apiKey}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content?.trim();
    if (!text) return null;
    return text.replace(/^["「]|["」]$/g, '').split('\n')[0].slice(0, 90);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}