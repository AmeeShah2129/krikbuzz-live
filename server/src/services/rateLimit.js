// A sliding window: at most `max` calls in the last `windowMs` for each key.
function createLimiter(max, windowMs) {
  const calls = new Map(); // key -> times of recent calls

  // Returns 0 if allowed, or the number of seconds to wait.
  function check(key, now = Date.now()) {
    const recent = (calls.get(key) || []).filter((t) => t > now - windowMs);
    if (recent.length >= max) {
      calls.set(key, recent);
      return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
    }
    recent.push(now);
    calls.set(key, recent);
    return 0;
  }

  // Forget people who left, so the map doesn't grow forever.
  setInterval(() => {
    for (const [key, times] of calls) {
      if (times.at(-1) <= Date.now() - windowMs) calls.delete(key);
    }
  }, 60000).unref();

  return check;
}

module.exports = { createLimiter };
