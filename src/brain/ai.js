export async function aiLine({
  cfg,
  persona,
  speakerName,
  otherName,
  transcript,
  temperature = 0.95,
  maxTokens = 80,
  maxChars = 90,
  timeoutMs = 12000,
}) {
  if (!cfg.ai.enabled) return null;

  const body = {
    model: cfg.ai.model,
    temperature,
    max_tokens: maxTokens,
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
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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
    return text.replace(/^["「]|["」]$/g, '').split('\n')[0].slice(0, maxChars);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}