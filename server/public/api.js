// Talks to our server, and remembers who is logged in.

const STORAGE_KEY = 'krikbuzz-session';

// Some browsers block storage in private mode. Then the login lasts until refresh.
let session = null;
try { session = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}

export const currentUser = () => session?.user || null;

export function setSession(next) {
  session = next;
  try {
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {}
  document.dispatchEvent(new Event('session'));
}

export async function api(path, body) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(session && { Authorization: `Bearer ${session.token}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && session) {
    setSession(null);
    throw new Error('Your login has ended. Please log in again.');
  }
  throw new Error(data.error || 'Something went wrong. Please try again.');
}
