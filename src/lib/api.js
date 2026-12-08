// Talks to the server in server/. The browser sends the session cookie by itself, so the app never
// handles the session token. Every call also sends a header the server requires, which blocks
// requests forged by other websites.
export const SIGNED_OUT_EVENT = 'gym:signed-out';

// Empty when the web app and the API share one address. A web app hosted elsewhere (GitHub Pages)
// is built with VITE_API_URL set to the server, e.g. https://km-fitness.example.com.
export const API_BASE = String(import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '');
export const apiUrl = (path) => `${API_BASE}/api${path}`;
export const CREDENTIALS = API_BASE ? 'include' : 'same-origin';

export class ApiError extends Error {
  constructor(message, status = 0, errors = null) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      credentials: CREDENTIALS,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection, or that the server is running.');
  }
  if (res.status === 204) return null;
  let data = {};
  let readable = true;
  try {
    data = await res.json();
  } catch {
    readable = false;
  }
  if (!res.ok) {
    // The session ended (expired, idle, or signed out elsewhere). Sign-in screens handle their own 401s.
    if (res.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: data.reason === 'idle' ? data.error : '' }));
    }
    throw new ApiError(data.error || `The server answered ${res.status}.`, res.status, data.errors ?? null);
  }
  // A page or proxy that answers 200 with something other than JSON is not our server.
  if (!readable) throw new ApiError('The server sent a reply the app could not read.', res.status);
  return data;
}

// Field messages first, so the toast says what to fix.
export function errorText(err) {
  return err.errors ? Object.values(err.errors).join(' ') : err.message;
}
