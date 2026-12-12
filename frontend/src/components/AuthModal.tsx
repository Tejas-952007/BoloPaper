import { useState } from 'react'
import { CheckCircle2, Loader2, X } from 'lucide-react'
import { apiFetch, formatNetworkError, setAuthToken } from '../lib/api'
import type { AuthUser } from '../types'
import { SigmaLogo } from './SigmaLogo'

interface AuthModalProps {
  open: boolean
  onClose: () => void
  onAuthenticated: (user: AuthUser) => void
}

type AuthMode = 'login' | 'register' | 'forgot' | 'reset'

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>('login')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setNotice(null)
    setLoading(true)
    try {
      if (mode === 'forgot') {
        const res = await apiFetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body.detail || 'Could not request password reset')
        }
        setDemoCode(body.demo_reset_code || null)
        if (body.demo_reset_code) {
          setResetCode(String(body.demo_reset_code))
        }
        setNotice(body.message || 'Reset code generated.')
        setMode('reset')
        return
      }

      if (mode === 'reset') {
        const res = await apiFetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            reset_code: resetCode.trim(),
            new_password: password,
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body.detail || 'Could not reset password')
        }
        setPassword('')
        setResetCode('')
        setDemoCode(null)
        setNotice('Password updated! Sign in with your new password.')
        setMode('login')
        return
      }

      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register'
      const payload =
        mode === 'login'
          ? { email: email.trim(), password }
          : {
              name: name.trim(),
              username: username.trim() || undefined,
              email: email.trim(),
              password,
            }
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body.detail || 'Authentication failed')
      }
      setAuthToken(body.token)
      onAuthenticated(body.user as AuthUser)
      setName('')
      setUsername('')
      setEmail('')
      setPassword('')
      setNotice(null)
      setDemoCode(null)
      onClose()
    } catch (err) {
      setError(formatNetworkError(err, 'Could not complete request'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="relative w-full max-w-[420px] rounded-[20px] bg-[#f5f3ee] border border-[#141413]/15 shadow-[0_24px_64px_-18px_rgba(20,20,19,0.45)] overflow-hidden">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-[#5a5952] hover:bg-[#141413]/8 hover:text-[#141413] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="px-7 pt-7 pb-6">
          <div className="flex items-center gap-2.5 mb-5">
            <SigmaLogo size={28} />
            <span className="font-display text-[19px] font-semibold tracking-tight text-[#141413]">
              Sigma<span className="text-[#d94826]">FM</span>
            </span>
          </div>

          <h2
            id="auth-modal-title"
            className="font-display text-[24px] font-semibold text-[#141413] tracking-tight"
          >
            {mode === 'login'
              ? 'Sign in to your account'
              : mode === 'register'
                ? 'Create your account'
                : mode === 'forgot'
                  ? 'Reset your password'
                  : 'Enter reset code'}
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-[1.5] text-[#5a5952]">
            {mode === 'forgot' || mode === 'reset'
              ? 'We will verify your single-use 6-digit code and sign out all older sessions for safety.'
              : 'Keep your uploaded PDFs, chapter audiobooks, and study chats strictly tied to your account.'}
          </p>

          {(mode === 'login' || mode === 'register') && (
            <div className="mt-5 inline-flex w-full rounded-full bg-[#eae6dc] p-1 border border-[#141413]/10">
              <button
                type="button"
                onClick={() => {
                  setMode('login')
                  setError(null)
                }}
                className={`flex-1 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#141413] text-[#f5f3ee]'
                    : 'text-[#5a5952] hover:text-[#141413]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register')
                  setError(null)
                }}
                className={`flex-1 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#141413] text-[#f5f3ee]'
                    : 'text-[#5a5952] hover:text-[#141413]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {notice && (
            <p className="mt-4 text-[12.5px] text-[#14532d] bg-[#f0fdf4] border border-[#bbf7d0] rounded-[10px] px-3.5 py-2 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#15803d]" />
              <span>
                {notice}
                {demoCode ? ` (Hackathon demo code: ${demoCode})` : ''}
              </span>
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {mode === 'register' && (
              <>
                <div className="space-y-1">
                  <label htmlFor="auth-name" className="block text-[12px] font-medium text-[#141413]">
                    Display name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Tejas Ingle"
                    className="w-full h-11 px-4 rounded-[12px] bg-white border border-[#141413]/15 text-[14px] text-[#141413] placeholder:text-[#5a5952]/60 focus:outline-none focus:border-[#d94826]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="auth-username" className="block text-[12px] font-medium text-[#141413]">
                    Public @username
                  </label>
                  <div className="flex items-center h-11 px-4 rounded-[12px] bg-white border border-[#141413]/15 focus-within:border-[#d94826]">
                    <span className="text-[#5a5952] font-mono-num mr-1">@</span>
                    <input
                      id="auth-username"
                      type="text"
                      value={username}
                      onChange={(e) =>
                        setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24))
                      }
                      placeholder="tejas_math"
                      className="w-full bg-transparent text-[14px] font-mono-num text-[#141413] placeholder:text-[#5a5952]/60 focus:outline-none"
                    />
                  </div>
                  <p className="text-[11px] text-[#5a5952]">
                    Shown on your public creator profile (lowercase, numbers, underscores).
                  </p>
                </div>
              </>
            )}

            <div className="space-y-1">
              <label htmlFor="auth-email" className="block text-[12px] font-medium text-[#141413]">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full h-11 px-4 rounded-[12px] bg-white border border-[#141413]/15 text-[14px] text-[#141413] placeholder:text-[#5a5952]/60 focus:outline-none focus:border-[#d94826]"
              />
            </div>

            {mode === 'reset' && (
              <div className="space-y-1">
                <label htmlFor="auth-code" className="block text-[12px] font-medium text-[#141413]">
                  6-digit reset code
                </label>
                <input
                  id="auth-code"
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder="123456"
                  className="w-full h-11 px-4 rounded-[12px] bg-white border border-[#141413]/15 text-[14px] font-mono-num text-[#141413] focus:outline-none focus:border-[#d94826]"
                />
              </div>
            )}

            {mode !== 'forgot' && (
              <div className="space-y-1">
                <label htmlFor="auth-password" className="block text-[12px] font-medium text-[#141413]">
                  {mode === 'reset' ? 'New password' : 'Password'}
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'login' ? 1 : 6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Your password' : 'At least 6 characters'}
                  className="w-full h-11 px-4 rounded-[12px] bg-white border border-[#141413]/15 text-[14px] text-[#141413] placeholder:text-[#5a5952]/60 focus:outline-none focus:border-[#d94826]"
                />
              </div>
            )}

            {error && (
              <p className="text-[12.5px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[10px] px-3.5 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 rounded-full bg-[#d94826] text-white text-[14px] font-medium inline-flex items-center justify-center gap-2 hover:bg-[#c23d1e] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'forgot'
                    ? 'Send Reset Code'
                    : 'Update Password'}
            </button>

            <div className="pt-1 text-center">
              {mode === 'login' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot')
                    setError(null)
                    setNotice(null)
                  }}
                  className="text-[12.5px] text-[#5a5952] hover:text-[#d94826] cursor-pointer"
                >
                  Forgot password?
                </button>
              ) : mode === 'forgot' || mode === 'reset' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login')
                    setError(null)
                    setNotice(null)
                  }}
                  className="text-[12.5px] text-[#5a5952] hover:text-[#141413] cursor-pointer"
                >
                  ← Back to Sign In
                </button>
              ) : null}
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
