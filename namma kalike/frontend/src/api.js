export const SESSION_KEY = 'nammaKalikeSession';

// Supports both same-origin reverse proxy (/api) and external split deployment (VITE_API_URL=https://api.example.com)
const API_ORIGIN = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
export const API_BASE = `${API_ORIGIN}/api`;

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getStoredSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

export async function request(path, options = {}) {
  const session = getStoredSession();
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: API_ORIGIN ? 'include' : 'same-origin',
    });
  } catch {
    throw new ApiError('Cannot reach the portal API. Check that the server is running.', 503);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      window.dispatchEvent(new CustomEvent('namma:unauthorized'));
    }
    const fallback = response.status === 503
      ? 'The portal service is temporarily unavailable. Please try again.'
      : response.status === 403
        ? 'You do not have permission to access this resource.'
        : `Request failed (${response.status}).`;
    throw new ApiError(result.error || fallback, response.status, result.code);
  }
  return result;
}

export async function downloadFile(path, filename) {
  const session = getStoredSession();
  const headers = {};
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;

  const response = await fetch(`${API_BASE}${path}`, {
    headers,
    credentials: API_ORIGIN ? 'include' : 'same-origin',
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new ApiError(err.error || `Download failed (${response.status}).`, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
