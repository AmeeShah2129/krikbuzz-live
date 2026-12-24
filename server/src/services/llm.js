// One small function for every AI call. Returns the reply, or null if the AI
// is off, slow, broken or out of quota. Callers always have a fallback.

const URL = process.env.LLM_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const MODEL = 'gemini-3.5-flash-lite';

let pausedUntil = 0; // when we may call again after "too many requests"

const isEnabled = () => !!process.env.GEMINI_API_KEY;

// Finds the JSON object in a reply, even if the AI wrapped it in other text.
function parseJson(text) {
  try {
    return JSON.parse(text.match(/\{[\s\S]*\}/)[0]);
  } catch {
    return null;
  }
}

// `job` is only used in the log. With json: true the reply is an object, not text.
async function askLLM(job, system, user, { timeoutMs = 3000, json = false, maxTokens = 300 } = {}) {
  if (!isEnabled() || Date.now() < pausedUntil) return null;
  try {
    const res = await fetch(URL, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.GEMINI_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        reasoning_effort: 'minimal',
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    if (res.status === 429) pausedUntil = Date.now() + 60000;
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const text = data.choices[0].message.content?.trim() || null;
    return json && text ? parseJson(text) : text;
  } catch (e) {
    console.error(`AI ${job} failed:`, e.message);
    return null;
  }
}

module.exports = { askLLM, isEnabled, parseJson };
