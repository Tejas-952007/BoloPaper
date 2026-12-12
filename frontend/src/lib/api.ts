/// <reference types="vite/client" />

const DEFAULT_PROD_API = 'https://bolopaper-api.onrender.com'
const WORKSPACE_STORAGE_KEY = 'sigmafm_workspace_id'
const AUTH_TOKEN_STORAGE_KEY = 'sigmafm_auth_token'

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (typeof window !== 'undefined' && window.location.hostname.endsWith('vercel.app')
    ? DEFAULT_PROD_API
    : '')

function generateWorkspaceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(18)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return `sfm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`
}

/**
 * Return this browser/device's private workspace ID.
 * Stored in localStorage so every user only sees their own PDFs and audio.
 */
export function getWorkspaceId(): string {
  if (typeof window === 'undefined') return 'server_workspace_placeholder'
  try {
    const existing = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) {
      return existing
    }
    const created = generateWorkspaceId()
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, created)
    return created
  } catch {
    return generateWorkspaceId()
  }
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setAuthToken(token: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token)
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}

export function workspaceHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra)
  headers.set('X-Sigma-Workspace', getWorkspaceId())
  const token = getAuthToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  return headers
}

/**
 * Resolve an API path so local dev uses Vite's /api proxy while Vercel production
 * calls the persistent Render backend directly (avoiding Vercel's 4.5 MB & 25s proxy limits).
 */
export function apiUrl(path: string): string {
  if (!API_BASE || path.startsWith('http://') || path.startsWith('https://')) {
    return path
  }
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * Authenticated workspace fetch wrapper that attaches X-Sigma-Workspace automatically.
 */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(apiUrl(path), {
    ...init,
    headers: workspaceHeaders(init.headers),
  })
}

export function formatNetworkError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : fallback
  if (msg === 'Failed to fetch' || msg.includes('NetworkError') || msg.includes('Load failed')) {
    return 'Backend server is waking up (free tier takes ~30–50s) or unreachable. Please wait a moment and try again.'
  }
  return msg
}
