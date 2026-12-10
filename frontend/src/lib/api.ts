/// <reference types="vite/client" />

const DEFAULT_PROD_API = 'https://bolopaper-api.onrender.com'

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (typeof window !== 'undefined' && window.location.hostname.endsWith('vercel.app')
    ? DEFAULT_PROD_API
    : '')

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

export function formatNetworkError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : fallback
  if (msg === 'Failed to fetch' || msg.includes('NetworkError') || msg.includes('Load failed')) {
    return 'Backend server is waking up (free tier takes ~30–50s) or unreachable. Please wait a moment and try again.'
  }
  return msg
}
