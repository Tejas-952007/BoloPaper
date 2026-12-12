import { useState } from 'react'
import { LogOut, Menu, Upload, User, X } from 'lucide-react'
import type { AuthUser } from '../types'
import { SigmaLogo } from './SigmaLogo'

interface NavbarProps {
  activeView: 'studio' | 'library'
  onNavigate: (view: 'studio' | 'library', sectionId?: string) => void
  onUploadClick: () => void
  uploading: boolean
  user: AuthUser | null
  onOpenAuth: () => void
  onLogout: () => void
}

export function Navbar({
  activeView,
  onNavigate,
  onUploadClick,
  uploading,
  user,
  onOpenAuth,
  onLogout,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false)

  const handleLink = (view: 'studio' | 'library', sectionId?: string) => {
    setMobileOpen(false)
    onNavigate(view, sectionId)
  }

  return (
    <header className="fixed inset-x-0 top-4 z-30 px-4 pointer-events-none">
      <div className="pointer-events-auto max-w-[860px] mx-auto h-14 px-3.5 md:px-4 rounded-full bg-[#191512]/94 backdrop-blur-md border border-white/12 shadow-[0_14px_38px_-12px_rgba(25,21,18,0.45)] flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: SigmaFM Geometric Mark + Wordmark */}
        <button
          type="button"
          onClick={() => handleLink('studio', 'top')}
          className="pl-1.5 flex items-center gap-2.5 text-[#f5f3ee] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          <SigmaLogo size={24} className="shrink-0" />
          <span className="font-display text-[16px] font-semibold tracking-tight whitespace-nowrap">
            Sigma<span className="text-[#f26b49]">FM</span>
          </span>
        </button>

        {/* Center: Clean links */}
        <nav aria-label="Main" className="hidden md:flex items-center gap-6">
          <button
            type="button"
            onClick={() => handleLink('studio', 'studio')}
            className={`text-[14px] font-medium transition-colors cursor-pointer ${
              activeView === 'studio'
                ? 'text-white'
                : 'text-[#b8b2a8] hover:text-white'
            }`}
          >
            Studio
          </button>
          <button
            type="button"
            onClick={() => handleLink('library')}
            className={`text-[14px] font-medium transition-colors cursor-pointer ${
              activeView === 'library'
                ? 'text-white'
                : 'text-[#b8b2a8] hover:text-white'
            }`}
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => handleLink('studio', 'translator')}
            className="text-[14px] font-medium text-[#b8b2a8] hover:text-white transition-colors cursor-pointer"
          >
            Translator
          </button>
          <button
            type="button"
            onClick={() => handleLink('studio', 'analytics')}
            className="text-[14px] font-medium text-[#b8b2a8] hover:text-white transition-colors cursor-pointer"
          >
            Analytics
          </button>
          <button
            type="button"
            onClick={() => handleLink('studio', 'paper')}
            className="text-[14px] font-medium text-[#b8b2a8] hover:text-white transition-colors cursor-pointer"
          >
            Paper
          </button>
        </nav>

        {/* Right: Auth + Upload CTA */}
        <div className="flex items-center gap-2">
          {user ? (
            <button
              type="button"
              onClick={onLogout}
              title={`Signed in as ${user.email} — click to sign out`}
              className="hidden sm:inline-flex h-9 px-3 rounded-full border border-white/15 bg-white/6 text-[#f5f3ee] text-[12.5px] font-medium items-center gap-1.5 hover:bg-white/14 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="max-w-[90px] truncate">{user.name.split(' ')[0]}</span>
              <LogOut className="w-3.5 h-3.5 text-[#d4d0c8]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="hidden sm:inline-flex h-9 px-3.5 rounded-full border border-white/18 text-[#f5f3ee] text-[13px] font-medium items-center gap-1.5 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <User className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onUploadClick}
            disabled={uploading}
            className="h-9 px-4 rounded-full bg-white text-[#191512] text-[13.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#f5f3ee] active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Reading...' : 'Upload PDF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label="Menu"
            className="md:hidden h-9 w-9 rounded-full border border-white/15 inline-flex items-center justify-center text-[#f7f3ec]"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="pointer-events-auto md:hidden max-w-[780px] mx-auto mt-2 rounded-[20px] bg-[#191512]/96 backdrop-blur-md border border-white/12 px-5 py-3 flex flex-col divide-y divide-white/10 text-[15px] font-medium text-[#f7f3ec]">
          <button type="button" className="text-left min-h-[44px] flex items-center" onClick={() => handleLink('studio', 'studio')}>
            Studio
          </button>
          <button type="button" className="text-left min-h-[44px] flex items-center" onClick={() => handleLink('library')}>
            Library
          </button>
          <button type="button" className="text-left min-h-[44px] flex items-center" onClick={() => handleLink('studio', 'translator')}>
            Translator
          </button>
          <button type="button" className="text-left min-h-[44px] flex items-center" onClick={() => handleLink('studio', 'analytics')}>
            Analytics
          </button>
          <button type="button" className="text-left min-h-[44px] flex items-center" onClick={() => handleLink('studio', 'paper')}>
            Paper
          </button>
          {user ? (
            <button
              type="button"
              className="text-left min-h-[44px] flex items-center justify-between text-[#f26b49]"
              onClick={() => {
                setMobileOpen(false)
                onLogout()
              }}
            >
              <span>Sign out ({user.name})</span>
              <LogOut className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              className="text-left min-h-[44px] flex items-center justify-between text-[#f26b49]"
              onClick={() => {
                setMobileOpen(false)
                onOpenAuth()
              }}
            >
              <span>Sign In / Create Account</span>
              <User className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
    </header>
  )
}
