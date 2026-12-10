import { useState } from 'react'
import { Menu, Upload, X } from 'lucide-react'

interface NavbarProps {
  activeView: 'studio' | 'library'
  onNavigate: (view: 'studio' | 'library', sectionId?: string) => void
  onUploadClick: () => void
  uploading: boolean
}

export function Navbar({
  activeView,
  onNavigate,
  onUploadClick,
  uploading,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false)

  const handleLink = (view: 'studio' | 'library', sectionId?: string) => {
    setMobileOpen(false)
    onNavigate(view, sectionId)
  }

  return (
    <header className="fixed inset-x-0 top-4 z-30 px-4 pointer-events-none">
      <div className="pointer-events-auto max-w-[780px] mx-auto h-14 px-3.5 md:px-4 rounded-full bg-[#191512]/94 backdrop-blur-md border border-white/12 shadow-[0_14px_38px_-12px_rgba(25,21,18,0.45)] flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Geometric mark + brand */}
        <button
          type="button"
          onClick={() => handleLink('studio', 'top')}
          className="pl-2 flex items-center gap-2.5 text-[#f7f3ec] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <circle cx="12" cy="12" r="8.5" stroke="#f7f3ec" strokeWidth="2.1" />
            <circle cx="12" cy="12" r="3.4" fill="#86efac" />
          </svg>
          <span className="font-display text-[16px] font-semibold tracking-tight whitespace-nowrap">
            BoloPaper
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

        {/* Right: Bright White Pill CTA */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onUploadClick}
            disabled={uploading}
            className="h-9 px-4 rounded-full bg-white text-[#191512] text-[13.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#efe9e0] active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer whitespace-nowrap"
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
        </div>
      )}
    </header>
  )
}
