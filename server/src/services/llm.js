// One small function for every AI call. Returns the reply text, or null if the
// AI is off, slow, broken or out of quota. Callers always have a fallback.

const URL = process.env.LLM_URL || 'https://api.groq.com/openai/v1/chat/completions';

// Groq's free limits are per model, so each job gets its own model.
const MODELS = {
  moderation: { model: 'openai/gpt-oss-20b', reasoning_effort: 'low' },
  ask: { model: 'openai/gpt-oss-120b', reasoning_effort: 'low' },
  commentary: { model: 'qwen/qwen3.8-27b', reasoning_effort: 'none' },
};

const pausedUntil = {}; // job -> time when we may call again after a 429

const isEnabled = () => !!process.env.GROQ_API_KEY;

async function askLLM(job, system, user, { timeoutMs = 3000, json = false } = {}) {
  if (!isEnabled() || Date.now() < (pausedUntil[job] || 0)) return null;
  try {
    const res = await fetch(URL, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        ...MODELS[job],
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_completion_tokens: 400,
        ...(json && { response_format: { type: 'json_object' } }),
      }),
    });
    if (res.status === 429) {
      const seconds = Number(res.headers.get('retry-after')) || 60;
      pausedUntil[job] = Date.now() + seconds * 1000;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.choices[0].message.content?.trim() || null;
  } catch (e) {
    console.error(`AI ${job} failed:`, e.message);
    return null;
  }
}

module.exports = { askLLM, isEnabled };
