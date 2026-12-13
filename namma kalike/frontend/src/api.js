export const SESSION_KEY = 'nammaKalikeSession';

export class ApiError extends Error {
  constructor(message, status, code = null, data = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function getStoredSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

export function getCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

export async function request(path, options = {}) {
  const session = getStoredSession();
  const csrf = session?.csrfToken || getCookie('mais_csrf');
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  if (csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes((options.method || 'GET').toUpperCase())) {
    headers['X-CSRF-Token'] = csrf;
  }

  let response;
  try {
    response = await fetch(`/api${path}`, { credentials: 'include', ...options, headers });
  } catch {
    throw new ApiError('Cannot reach the portal API. Check that the Docker services are running.', 503);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/mfa')) {
      window.dispatchEvent(new CustomEvent('namma:unauthorized'));
    }
    const fallback = response.status === 503
      ? 'The portal service is temporarily unavailable. Please try again.'
      : response.status === 403
        ? 'You do not have permission to access this resource.'
        : `Request failed (${response.status}).`;
    throw new ApiError(result.error || fallback, response.status, result.code || null, result);
  }
  return result;
}

export async function uploadForm(path, formData) {
  const session = getStoredSession();
  const csrf = session?.csrfToken || getCookie('mais_csrf');
  const headers = {};
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  if (csrf) headers['X-CSRF-Token'] = csrf;

  const response = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(result.error || `Upload failed (${response.status}).`, response.status, result.code || null, result);
  }
  return result;
}

export async function downloadFile(path, fallbackFilename) {
  const session = getStoredSession();
  const headers = {};
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;

  const response = await fetch(`/api${path}`, { credentials: 'include', headers });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new ApiError(err.error || `Download failed (${response.status}).`, response.status, err.code || null);
  }
  const blob = await response.blob();
  const disp = response.headers.get('content-disposition') || '';
  const match = disp.match(/filename="([^"]+)"/i);
  const filename = match ? match[1] : fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Cross-tab live sync for enrollment / course updates
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('namma_kalike_sync') : null;

export function broadcastSync(topic) {
  window.dispatchEvent(new CustomEvent('namma:sync', { detail: topic }));
  try {
    channel?.postMessage(topic);
  } catch {
    // ignore
  }
}

export function subscribeSync(callback) {
  const onWin = (e) => callback(e.detail);
  const onBc = (e) => callback(e.data);
  window.addEventListener('namma:sync', onWin);
  channel?.addEventListener('message', onBc);
  return () => {
    window.removeEventListener('namma:sync', onWin);
    channel?.removeEventListener('message', onBc);
  };
}
