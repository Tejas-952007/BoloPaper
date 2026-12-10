import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, FileUp, Library, Upload } from 'lucide-react'
import { Navbar } from './components/Navbar'
import { apiUrl, formatNetworkError } from './lib/api'
import { HeroWindow } from './components/HeroWindow'
import { LiveStudio } from './components/LiveStudio'
import { AudiobookAlbum } from './components/AudiobookAlbum'
import { LatexPlayground } from './components/LatexPlayground'
import { AnalyticsSection } from './components/AnalyticsSection'
import type {
  AudiobookJobStatus,
  PdfAnalysisResponse,
  VoiceOption,
} from './types'

export function App() {
  const [activeView, setActiveView] = useState<'studio' | 'library'>(() =>
    window.location.hash === '#library' ? 'library' : 'studio',
  )
  const [docData, setDocData] = useState<PdfAnalysisResponse | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0)
  const [completedJob, setCompletedJob] = useState<AudiobookJobStatus | null>(null)
  const [voices, setVoices] = useState<VoiceOption[]>([
    { id: 'en-US-AriaNeural', label: 'Aria (US English, Natural)' },
  ])
  const [uploading, setUploading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const onHashChange = () => {
      setActiveView(window.location.hash === '#library' ? 'library' : 'studio')
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => {
    const loadVoices = async () => {
      try {
        const res = await fetch(apiUrl('/api/voices'))
        if (res.ok) {
          setVoices(await res.json())
        }
      } catch {
        // Keep default voice option if backend is offline
      }
    }
    void loadVoices()
  }, [])

  const navigateTo = (view: 'studio' | 'library', sectionId?: string) => {
    setActiveView(view)
    if (view === 'library') {
      window.history.replaceState(null, '', '#library')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    window.history.replaceState(null, '', sectionId ? `#${sectionId}` : '#studio')
    if (sectionId) {
      requestAnimationFrame(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' })
      })
    }
  }

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return
    setSelectedFile(file)
    setActiveView('studio')
    setUploading(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch(apiUrl('/api/analyze-pdf'), {
        method: 'POST',
        body: formData,
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: 'Upload failed' }))
        throw new Error(err.detail || 'Failed to parse PDF')
      }
      setDocData(await res.json())
      requestAnimationFrame(() => {
        document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth' })
      })
    } catch (err) {
      setError(formatNetworkError(err, 'PDF upload failed'))
    } finally {
      setUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  return (
    <div id="top" className="min-h-screen bg-[#efe9e0] text-[#22261f] flex flex-col">
      <Navbar
        activeView={activeView}
        onNavigate={navigateTo}
        onUploadClick={() => fileInputRef.current?.click()}
        uploading={uploading}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => void handleFileSelected(e.target.files?.[0])}
      />

      {activeView === 'library' ? (
        <main className="flex-1 pt-24 md:pt-32 pb-20">
          <section className="max-w-[1280px] mx-auto px-6 md:px-10">
            <div className="max-w-2xl mb-8">
              <p className="text-[13px] font-mono-num uppercase tracking-wider text-[#2e5b44]">
                Audiobook Library
              </p>
              <h1 className="mt-2 font-display text-[34px] md:text-[46px] font-medium leading-[1.08] text-[#22261f]">
                Your Audiobook History &amp; Chapter Albums
              </h1>
              <p className="mt-3 text-[16px] text-[#5a5c53]">
                Select any saved textbook to play its chapters sequentially with auto-advance,
                live frequency waveforms, and MP3 downloads.
              </p>
            </div>

            <AudiobookAlbum
              refreshKey={libraryRefreshKey}
              newlyCompletedJob={completedJob}
              voices={voices}
              onBackToStudio={() => navigateTo('studio', 'studio')}
            />
          </section>
        </main>
      ) : (
        <main className="flex-1 pt-20 md:pt-28">
          {/* Taste-Skill Centred Hero + Lit Window */}
          <section className="max-w-[1280px] mx-auto px-6 md:px-10 pt-8 md:pt-12">
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="max-w-[820px] mx-auto text-center"
            >
              <button
                type="button"
                onClick={() => navigateTo('library')}
                className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-[#e2d9cb]/75 border border-[#22261f]/10 text-[13px] font-medium text-[#22261f] hover:border-[#22261f]/30 transition-colors cursor-pointer"
              >
                <span>BoloPaper Studio</span>
                <span className="text-[#5a5c53]">Open Audiobook Library →</span>
              </button>

              <h1 className="mt-5 font-display text-[40px] sm:text-[54px] md:text-[68px] font-medium leading-[1.03] tracking-[-0.04em] text-[#22261f]">
                Listen to math papers without broken equations
              </h1>

              <p className="mt-5 text-[17px] md:text-[19px] leading-[1.55] text-[#5a5c53] max-w-[52ch] mx-auto">
                BoloPaper normalizes compiled LaTeX formulas into spoken English before
                neural TTS synthesis, with chapter albums and document telemetry.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-11 px-6 rounded-full bg-[#2e5b44] text-white text-[15px] font-medium inline-flex items-center gap-2 hover:-translate-y-0.5 active:translate-y-0 transition-transform cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload your PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('library')}
                  className="h-11 px-6 rounded-full border border-[#22261f]/18 bg-transparent text-[#22261f] text-[15px] font-medium inline-flex items-center gap-2 hover:bg-[#e2d9cb]/60 transition-colors cursor-pointer"
                >
                  <Library className="w-4 h-4" />
                  <span>Audiobook Library</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </motion.div>

            <div className="mt-10 md:mt-12">
              <HeroWindow />
            </div>
          </section>

          {/* Interactive Document & Audio Studio */}
          <section id="studio" className="max-w-[1280px] mx-auto px-6 md:px-10 py-20">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
              <div className="max-w-2xl">
                <h2 className="font-display text-[28px] md:text-[38px] font-medium text-[#22261f]">
                  BoloPaper Audio Studio.{' '}
                  <span className="text-[#5a5c53]">Upload any PDF to begin.</span>
                </h2>
              </div>
              {completedJob && (
                <button
                  type="button"
                  onClick={() => navigateTo('library')}
                  className="h-10 px-5 rounded-full bg-[#22261f] text-[#efe9e0] text-[14px] font-medium inline-flex items-center gap-2 hover:bg-[#2e5b44] transition-colors cursor-pointer"
                >
                  <Library className="w-4 h-4" />
                  <span>Open Album in Library</span>
                </button>
              )}
            </div>

            {error && (
              <div className="mb-6 p-4 rounded-[12px] bg-[#fef2f2] border border-[#dc2626]/20 text-[14px] text-[#991b1b]">
                {error}
              </div>
            )}

            {docData ? (
              <LiveStudio
                filename={docData.filename}
                pdfFile={selectedFile}
                totalPages={docData.total_pages}
                pages={docData.pages}
                voices={voices}
                onJobCompleted={(job) => {
                  setCompletedJob(job)
                  setLibraryRefreshKey((k) => k + 1)
                }}
                onJobProgress={(job) => {
                  const live = job.live_analytics
                  if (!live) return
                  setDocData((prev) =>
                    prev
                      ? {
                          ...prev,
                          processed_pages: live.processed_pages,
                          analytics: {
                            ...prev.analytics,
                            total_words: live.total_words,
                            math_segments: live.math_segments,
                            formula_density_pct: live.formula_density_pct,
                            estimated_minutes: live.estimated_minutes,
                            page_stats: live.page_stats,
                          },
                        }
                      : prev,
                  )
                }}
              />
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragActive(false)
                  void handleFileSelected(e.dataTransfer.files?.[0])
                }}
                className={`rounded-[16px] border-2 border-dashed p-12 text-center transition-colors ${
                  dragActive
                    ? 'border-[#2e5b44] bg-[#eef3ef]'
                    : 'border-[#22261f]/18 bg-[#f7f3ec]'
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-[#2e5b44]/12 text-[#2e5b44] mx-auto flex items-center justify-center mb-4">
                  <FileUp className="w-5 h-5" />
                </div>
                <h3 className="font-display text-[22px] font-medium text-[#22261f]">
                  {uploading
                    ? 'Extracting text and equations...'
                    : 'Drop a PDF here to create your audiobook'}
                </h3>
                <p className="mt-2 text-[15px] text-[#5a5c53] max-w-md mx-auto">
                  Supports textbooks, lecture notes, and research PDFs up to 50 MB.
                  Equations are normalized into spoken English automatically.
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="mt-6 h-11 px-6 rounded-full bg-[#22261f] text-[#efe9e0] text-[15px] font-medium inline-flex items-center gap-2 hover:bg-[#2e5b44] transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>{uploading ? 'Processing...' : 'Choose PDF File'}</span>
                </button>
              </div>
            )}
          </section>

          {/* Interactive LaTeX Normalizer + Broken Reader Comparison */}
          <section
            id="translator"
            className="border-t border-[#22261f]/10 bg-[#e2d9cb]/35 py-20"
          >
            <div className="max-w-[1280px] mx-auto px-6 md:px-10">
              <div className="max-w-2xl mb-10">
                <h2 className="font-display text-[28px] md:text-[38px] font-medium text-[#22261f]">
                  LaTeX to Spoken English.{' '}
                  <span className="text-[#5a5c53]">Side-by-side comparison.</span>
                </h2>
                <p className="mt-3 text-[16px] leading-[1.6] text-[#5a5c53]">
                  See how standard PDF readers mangle raw notation versus BoloPaper&apos;s
                  spoken normalization rendered with KaTeX.
                </p>
              </div>
              <LatexPlayground />
            </div>
          </section>

          {/* Document Analytics & Benchmark */}
          {docData && (
            <section id="analytics" className="border-t border-[#22261f]/10 py-20">
              <div className="max-w-[1280px] mx-auto px-6 md:px-10">
                <div className="max-w-2xl mb-10">
                  <h2 className="font-display text-[28px] md:text-[38px] font-medium text-[#22261f]">
                    Document Analytics &amp; Clarity Benchmark.
                  </h2>
                  <p className="mt-3 text-[16px] leading-[1.6] text-[#5a5c53]">
                    Real-time extraction telemetry from your uploaded PDF alongside Word
                    Error Rate benchmarks.
                  </p>
                </div>
                <AnalyticsSection data={docData} />
              </div>
            </section>
          )}

          {/* Dark Contrast Band: Architecture */}
          <section id="paper" className="bg-[#22261f] text-[#efe9e0] py-20">
            <div className="max-w-[1280px] mx-auto px-6 md:px-10 grid grid-cols-1 md:grid-cols-3 gap-10">
              <div>
                <p className="text-[13px] font-mono-num text-[#86efac] mb-2">
                  01 / EXTRACTION
                </p>
                <h3 className="font-display text-[22px] font-medium">
                  Layout-Aware PDF Parsing
                </h3>
                <p className="mt-2.5 text-[15px] leading-[1.65] text-[#a19e96]">
                  PyMuPDF extracts blocks cleanly, rejoins hyphenated academic columns,
                  and isolates mathematical segments from prose.
                </p>
              </div>

              <div>
                <p className="text-[13px] font-mono-num text-[#86efac] mb-2">
                  02 / NORMALIZATION
                </p>
                <h3 className="font-display text-[22px] font-medium">
                  LaTeX to Spoken English
                </h3>
                <p className="mt-2.5 text-[15px] leading-[1.65] text-[#a19e96]">
                  Translates powers, fractions, integrals, and Greek notation into natural
                  spoken English phrasing before audio synthesis.
                </p>
              </div>

              <div>
                <p className="text-[13px] font-mono-num text-[#86efac] mb-2">
                  03 / SYNTHESIS
                </p>
                <h3 className="font-display text-[22px] font-medium">
                  Full-Book Neural Audio
                </h3>
                <p className="mt-2.5 text-[15px] leading-[1.65] text-[#a19e96]">
                  Streams neural voices (English &amp; Marathi) with live frequency
                  waveforms and chapter-based audiobook albums.
                </p>
              </div>
            </div>
          </section>
        </main>
      )}

      <footer className="border-t border-[#22261f]/10 bg-[#efe9e0] py-9">
        <div className="max-w-[1280px] mx-auto px-6 md:px-10 flex flex-wrap items-center justify-between gap-4 text-[14px] text-[#5a5c53]">
          <span>BoloPaper — Mathematical PDF &amp; LaTeX Audio Studio</span>
          <span className="font-mono-num">FastAPI · PyMuPDF · KaTeX · Edge-TTS</span>
        </div>
      </footer>
    </div>
  )
}

export default App
