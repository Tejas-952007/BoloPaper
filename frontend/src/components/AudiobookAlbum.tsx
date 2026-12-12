import { useEffect, useRef, useState } from 'react'
import { apiFetch, apiUrl } from '../lib/api'
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Disc3,
  Download,
  Eye,
  Library,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  SkipBack,
  SkipForward,
  Trash2,
} from 'lucide-react'
import { AudioWaveform } from './AudioWaveform'
import { PdfHighlightViewer } from './PdfHighlightViewer'
import { AiStudyPanel } from './AiStudyPanel'
import { SeekBar } from './SeekBar'
import type {
  AudiobookChapter,
  AudiobookJobStatus,
  VoiceOption,
  WordTiming,
} from '../types'

interface AudiobookAlbumProps {
  refreshKey: number
  newlyCompletedJob: AudiobookJobStatus | null
  voices: VoiceOption[]
  onBackToStudio?: () => void
}

function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const rem = total % 60
  if (hrs > 0) {
    return `${hrs}h ${mins}m`
  }
  return `${mins}:${rem.toString().padStart(2, '0')}`
}

function formatDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function findActiveWordIndex(timings: WordTiming[], currentTime: number): number {
  let lo = 0
  let hi = timings.length - 1
  let result = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (timings[mid].start <= currentTime) {
      result = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (result !== -1 && currentTime > timings[result].end + 0.35) {
    return -1
  }
  return result
}

export function AudiobookAlbum({
  refreshKey,
  newlyCompletedJob,
  voices,
  onBackToStudio,
}: AudiobookAlbumProps) {
  const [books, setBooks] = useState<AudiobookJobStatus[]>([])
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeChapterIdx, setActiveChapterIdx] = useState<number>(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1.0)
  const [clearingStale, setClearingStale] = useState(false)
  const [selectedVoice, setSelectedVoice] = useState('en-US-AriaNeural')
  const [revoicingJobId, setRevoicingJobId] = useState<string | null>(null)
  const [revoiceProgress, setRevoiceProgress] = useState<string | null>(null)
  const [revoiceError, setRevoiceError] = useState<string | null>(null)
  const [showPdfSide, setShowPdfSide] = useState(false)
  const [timings, setTimings] = useState<WordTiming[]>([])
  const [activeWordIdx, setActiveWordIdx] = useState(-1)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const activeWordRef = useRef<HTMLSpanElement | null>(null)

  const loadLibrary = async () => {
    try {
      const res = await apiFetch('/api/jobs')
      if (!res.ok) return
      const data: AudiobookJobStatus[] = await res.json()
      setBooks(data)
      if (!selectedJobId && data.length > 0) {
        const firstReady = data.find(
          (b) => b.status === 'done' && b.audio_available !== false && b.chapters.length > 0,
        )
        const firstDone = data.find((b) => b.status === 'done' && b.chapters.length > 0)
        setSelectedJobId((firstReady ?? firstDone ?? data[0]).job_id)
      }
    } catch {
      // Ignore transient network errors on initial load
    }
  }

  useEffect(() => {
    void loadLibrary()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  // Keep polling Library automatically if any job is still running/queued (even after reload)
  useEffect(() => {
    const hasActive = books.some(
      (b) => b.status === 'running' || b.status === 'queued',
    )
    if (!hasActive) return
    const timer = window.setInterval(() => {
      void loadLibrary()
    }, 2000)
    const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books])

  useEffect(() => {
    if (newlyCompletedJob) {
      setSelectedJobId(newlyCompletedJob.job_id)
      setActiveChapterIdx(0)
      setIsPlaying(false)
      setProgress(0)
    }
  }, [newlyCompletedJob])

  const filteredBooks = books.filter((b) =>
    (b.title || 'Untitled Book').toLowerCase().includes(searchQuery.trim().toLowerCase()),
  )
  const selectedBook = books.find((b) => b.job_id === selectedJobId) ?? filteredBooks[0] ?? books[0] ?? null
  const chapters: AudiobookChapter[] = selectedBook?.chapters ?? []
  const activeChapter = chapters[activeChapterIdx] ?? null
  const totalDurationSec = chapters.reduce((acc, c) => acc + (c.duration_sec || 0), 0)
  const isAudioReady = selectedBook?.status === 'done' && selectedBook.audio_available !== false
  const staleCount = books.filter(
    (b) => b.status === 'failed' || (b.status === 'done' && b.audio_available === false),
  ).length

  // Load word-level timings for the active chapter
  useEffect(() => {
    if (!activeChapter || !isAudioReady) {
      setTimings([])
      setActiveWordIdx(-1)
      return
    }
    const audioFilename = activeChapter.audio_url.split('?', 1)[0].split('/').pop()
    if (!audioFilename) return

    let cancelled = false
    const loadTimings = async () => {
      try {
        const res = await apiFetch(`/api/timings/${encodeURIComponent(audioFilename)}`)
        if (!res.ok) {
          if (!cancelled) setTimings([])
          return
        }
        const data: WordTiming[] = await res.json()
        if (!cancelled) setTimings(Array.isArray(data) ? data : [])
      } catch {
        if (!cancelled) setTimings([])
      }
    }
    void loadTimings()
    const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return () => {
      cancelled = true
    }
  }, [activeChapter, isAudioReady])

  // requestAnimationFrame loop for live word/line highlighting
  useEffect(() => {
    if (!isPlaying || timings.length === 0) return
    let rafId = 0
    const tick = () => {
      const el = audioRef.current
      if (el) {
        const nextIdx = findActiveWordIndex(timings, el.currentTime)
        setActiveWordIdx((prev) => (prev === nextIdx ? prev : nextIdx))
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return () => window.cancelAnimationFrame(rafId)
  }, [isPlaying, timings])

  useEffect(() => {
    if (activeWordIdx >= 0 && activeWordRef.current) {
      activeWordRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeWordIdx])

  useEffect(() => {
    if (selectedBook?.voice) {
      setSelectedVoice(selectedBook.voice)
      setRevoiceError(null)
    }
  }, [selectedBook?.job_id, selectedBook?.voice])

  useEffect(() => {
    if (!revoicingJobId) return
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch(`/api/jobs/${revoicingJobId}`)
        if (!res.ok) return
        const next: AudiobookJobStatus = await res.json()
        setRevoiceProgress(`${next.done_pages}/${next.total_pages}p`)
        if (next.status === 'done') {
          setRevoicingJobId(null)
          setRevoiceProgress(null)
          await loadLibrary()
          setSelectedJobId(next.job_id)
          setActiveChapterIdx(0)
          setProgress(0)
          const firstCh = next.chapters[0]
          if (firstCh && audioRef.current) {
            audioRef.current.pause()
            audioRef.current.src = apiUrl(firstCh.audio_url)
            audioRef.current.load()
            audioRef.current.playbackRate = playbackRate
            audioRef.current.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false))
          }
        } else if (next.status === 'failed') {
          setRevoicingJobId(null)
          setRevoiceProgress(null)
          setRevoiceError(next.error || 'Voice regeneration failed')
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 1500)
    const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revoicingJobId, playbackRate])

  const handleApplyVoice = async () => {
    if (!selectedBook) return
    setRevoiceError(null)
    setRevoiceProgress('starting...')
    audioRef.current?.pause()
    setIsPlaying(false)
    try {
      const res = await apiFetch(`/api/jobs/${selectedBook.job_id}/revoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: selectedVoice, rate: '+0%' }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: 'Revoice failed' }))
        throw new Error(err.detail || 'Unable to apply voice')
      }
      const { job_id }: { job_id: string } = await res.json()
      setRevoicingJobId(job_id)
    } catch (err) {
      setRevoiceError(err instanceof Error ? err.message : 'Unable to apply voice')
    }
  }

  const playChapterAt = (idx: number) => {
    if (!isAudioReady) return
    const target = chapters[idx]
    if (!target) return
    setActiveChapterIdx(idx)
    setProgress(0)
    requestAnimationFrame(() => {
      if (audioRef.current) {
        audioRef.current.src = apiUrl(target.audio_url)
        audioRef.current.load()
        audioRef.current.playbackRate = playbackRate
        audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {})
      }
    })
  }

  const togglePlayAlbum = () => {
    if (!isAudioReady || !audioRef.current || chapters.length === 0) return
    if (!audioRef.current.src || !audioRef.current.src.includes(activeChapter?.audio_url ?? '__')) {
      playChapterAt(activeChapterIdx)
      return
    }
    if (isPlaying) {
      audioRef.current.pause()
      setIsPlaying(false)
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {})
    }
  }

  const handleNextChapter = () => {
    if (activeChapterIdx + 1 < chapters.length) {
      playChapterAt(activeChapterIdx + 1)
    } else {
      setIsPlaying(false)
      setProgress(100)
    }
  }

  const handlePrevChapter = () => {
    if (audioRef.current && audioRef.current.currentTime > 4) {
      audioRef.current.currentTime = 0
      return
    }
    if (activeChapterIdx > 0) {
      playChapterAt(activeChapterIdx - 1)
    }
  }

  const handleSkipSeconds = (delta: number) => {
    const el = audioRef.current
    if (!el || !el.duration) return
    el.currentTime = Math.max(0, Math.min(el.duration, el.currentTime + delta))
  }

  const handleSeek = (timeSec: number) => {
    const el = audioRef.current
    if (!el || !el.duration) return
    el.currentTime = Math.max(0, Math.min(el.duration, timeSec))
    setCurrentTime(el.currentTime)
    setProgress(Math.min(100, (el.currentTime / el.duration) * 100))
  }

  const handleDeleteBook = async (jobId: string) => {
    try {
      const res = await apiFetch(`/api/jobs/${jobId}`, { method: 'DELETE' })
      if (!res.ok) return
      setBooks((prev) => {
        const remaining = prev.filter((b) => b.job_id !== jobId)
        if (selectedJobId === jobId) {
          setSelectedJobId(remaining[0]?.job_id ?? null)
          setActiveChapterIdx(0)
          setIsPlaying(false)
          audioRef.current?.pause()
        }
        return remaining
      })
    } catch {
      // Ignore
    }
  }

  const handleClearStale = async () => {
    const stale = books.filter(
      (b) => b.status === 'failed' || (b.status === 'done' && b.audio_available === false),
    )
    if (stale.length === 0) return
    setClearingStale(true)
    try {
      await Promise.all(
        stale.map((b) => apiFetch(`/api/jobs/${b.job_id}`, { method: 'DELETE' })),
      )
      await loadLibrary()
    } finally {
      setClearingStale(false)
    }
  }

  if (books.length === 0) {
    const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return (
      <div className="bg-[#f7f3ec] border border-[#141413]/12 rounded-[16px] p-12 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-[#141413]/8 text-[#141413] mx-auto flex items-center justify-center">
          <Library className="w-5 h-5" />
        </div>
        <h3 className="font-display text-[22px] font-medium text-[#141413]">
          Your Audiobook Library is empty
        </h3>
        <p className="text-[15px] text-[#5a5952] max-w-md mx-auto">
          Upload any textbook or PDF in the Studio to generate a chapter-by-chapter album
          saved in your history.
        </p>
        {onBackToStudio && (
          <button
            type="button"
            onClick={onBackToStudio}
            className="h-10 px-5 rounded-full bg-[#d94826] text-white text-[14px] font-medium inline-flex items-center gap-2 hover:opacity-95 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Go to Studio</span>
          </button>
        )}
      </div>
    )
  }

  const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return (
    <div className="space-y-6">
      {/* Top Library Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 text-[#5a5952] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search saved audiobooks..."
            className="w-full h-10 pl-10 pr-4 rounded-full border border-[#141413]/15 bg-[#f7f3ec] text-[14px] text-[#141413] focus:outline-2 focus:outline-[#d94826]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {selectedBook?.pdf_available && (
            <button
              type="button"
              onClick={() => setShowPdfSide((prev) => !prev)}
              className={`h-10 px-4 rounded-full border text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                showPdfSide
                  ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                  : 'bg-[#f7f3ec] text-[#141413] border-[#141413]/15 hover:border-[#d94826]'
              }`}
            >
              <Eye className="w-4 h-4 shrink-0" />
              <span>{showPdfSide ? 'Hide PDF' : 'Preview PDF'}</span>
            </button>
          )}
          {staleCount > 0 && (
            <button
              type="button"
              onClick={() => void handleClearStale()}
              disabled={clearingStale}
              className="h-10 px-4 rounded-full border border-[#dc2626]/25 bg-[#fef2f2] text-[#991b1b] text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-[#fee2e2] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {clearingStale ? 'Clearing...' : `Clear ${staleCount}`}
              </span>
            </button>
          )}
          {onBackToStudio && (
            <button
              type="button"
              onClick={onBackToStudio}
              className="h-10 px-4 rounded-full border border-[#141413]/15 bg-[#f7f3ec] text-[#141413] text-[13px] font-medium inline-flex items-center gap-1.5 hover:border-[#d94826] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Studio</span>
            </button>
          )}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 gap-6 items-start ${
          showPdfSide && selectedBook?.pdf_available
            ? 'lg:grid-cols-[1fr_1fr]'
            : 'lg:grid-cols-[340px_1fr]'
        }`}
      >
        {/* Left: Synced Highlighted PDF Viewer (Desktop Side-by-Side) OR History Shelf */}
        {showPdfSide && selectedBook?.pdf_available ? (
          <div className="hidden lg:block">
            <PdfHighlightViewer
              jobId={selectedBook.job_id}
              pdfUrl={selectedBook.pdf_url}
              title={selectedBook.title || 'Untitled Book'}
              totalPages={selectedBook.total_pages}
              syncedPageNum={syncedPageNum}
              spokenWindow={spokenWindow}
              activeWordInWindow={activeWordInWindow}
              onShowHistory={() => setShowPdfSide(false)}
            />
          </div>
        ) : (
        <aside className="bg-[#f7f3ec] border border-[#141413]/12 rounded-[16px] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#141413]/10 bg-[#eae6dc]/45 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#d94826]" />
              <h3 className="font-display text-[16px] font-medium text-[#141413]">
                Saved Books ({filteredBooks.length})
              </h3>
            </div>
          </div>

          <div className="divide-y divide-[#141413]/8 max-h-[540px] overflow-y-auto">
            {filteredBooks.length === 0 ? (
              <p className="p-5 text-[14px] text-[#5a5952]">
                No books match &ldquo;{searchQuery}&rdquo;.
              </p>
            ) : (
              filteredBooks.map((book) => {
                const isSelected = book.job_id === selectedBook?.job_id
                const missingAudio =
                  book.status === 'done' && book.audio_available === false
                const statusBadge =
                  book.status === 'failed'
                    ? { label: 'Failed', cls: 'bg-[#fef2f2] text-[#991b1b]' }
                    : missingAudio
                      ? { label: 'Cache Cleared', cls: 'bg-[#fef3c7] text-[#92400e]' }
                      : book.status === 'done'
                        ? { label: 'Ready', cls: 'bg-[#d94826]/15 text-[#d94826]' }
                        : { label: `${book.progress}%`, cls: 'bg-[#141413]/10 text-[#141413]' }

                const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return (
                  <div
                    key={book.job_id}
                    className={`px-5 py-4 flex items-start justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-[#eef3ef]' : 'hover:bg-[#f5f3ee]/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedJobId(book.job_id)
                        setActiveChapterIdx(0)
                        setIsPlaying(false)
                        setProgress(0)
                        audioRef.current?.pause()
                      }}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <p className="text-[14.5px] font-medium text-[#141413] truncate">
                          {book.title || 'Untitled Book'}
                        </p>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[11px] font-mono-num px-2 py-0.5 rounded-full ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                        <span className="text-[12px] font-mono-num text-[#5a5952]">
                          {book.chapters.length} ch · {book.total_pages}p
                          {book.created_at ? ` · ${formatDate(book.created_at)}` : ''}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteBook(book.job_id)}
                      aria-label={`Delete ${book.title}`}
                      className="p-1.5 rounded-full text-[#5a5952] hover:text-[#991b1b] hover:bg-[#fef2f2] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </aside>
        )}

        {/* Right: Pocket-FM Style Album + Auto-Advancing Chapter Playlist */}
        {selectedBook && (
          <div className="bg-[#f7f3ec] border border-[#141413]/12 rounded-[16px] overflow-hidden">
            {/* Album Hero Card (stacks cleanly when PDF Side-by-Side is open) */}
            <div
              className={`bg-[#141413] text-[#f5f3ee] p-6 flex flex-col justify-between gap-5 ${
                showPdfSide ? '' : 'md:p-7 sm:flex-row sm:items-center'
              }`}
            >
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-16 h-16 rounded-[12px] bg-[#d94826] text-white flex items-center justify-center shrink-0">
                  <Disc3
                    className={`w-8 h-8 ${isPlaying ? 'animate-spin' : ''}`}
                    style={{ animationDuration: '6s' }}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono-num uppercase tracking-wider text-[#86efac]">
                    Audiobook Album · {isAudioReady ? 'Ready to Play' : selectedBook.status}
                  </p>
                  <h3 className="mt-1 font-display text-[24px] font-medium truncate">
                    {selectedBook.title || 'Untitled Book'}
                  </h3>
                  <p className="mt-1 text-[13px] font-mono-num text-[#a19e96]">
                    {chapters.length} chapters · {selectedBook.total_pages} pages ·{' '}
                    {formatDuration(totalDurationSec)} total · {selectedBook.voice}
                  </p>
                </div>
              </div>

              {chapters.length > 0 && isAudioReady && (
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handlePrevChapter}
                    title="Previous chapter"
                    className="h-10 w-10 rounded-full border border-white/15 text-[#f5f3ee] inline-flex items-center justify-center hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(-15)}
                    title="Back 15 seconds"
                    className="h-10 px-3 rounded-full border border-white/15 text-[#f5f3ee] text-[12px] font-mono-num inline-flex items-center gap-1 hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>15s</span>
                  </button>
                  <button
                    type="button"
                    onClick={togglePlayAlbum}
                    className="h-11 px-6 rounded-full bg-[#d94826] text-white text-[14px] font-medium inline-flex items-center gap-2 hover:bg-[#3a7054] transition-colors cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    <span>{isPlaying ? 'Pause' : 'Play Album'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(15)}
                    title="Forward 15 seconds"
                    className="h-10 px-3 rounded-full border border-white/15 text-[#f5f3ee] text-[12px] font-mono-num inline-flex items-center gap-1 hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <span>15s</span>
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextChapter}
                    title="Next chapter"
                    className="h-10 w-10 rounded-full border border-white/15 text-[#f5f3ee] inline-flex items-center justify-center hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Missing Audio Notice if cache was cleared */}
            {selectedBook.status === 'done' && selectedBook.audio_available === false && (
              <div className="px-6 py-3.5 bg-[#fef3c7]/70 border-b border-[#d97706]/25 flex items-center gap-2.5 text-[13.5px] text-[#92400e]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  Audio files for this book were cleared from disk cache. Re-upload the PDF
                  in Studio to regenerate chapters.
                </span>
              </div>
            )}

            {revoiceError && (
              <div className="px-6 py-3 bg-[#fef2f2] border-b border-[#dc2626]/20 text-[13px] text-[#991b1b]">
                {revoiceError}
              </div>
            )}

            {/* Active Track Bar + Clickable Seek Timeline + Live Frequency Waveform */}
            {chapters.length > 0 && isAudioReady && (
              <div className="px-6 py-4 border-b border-[#141413]/10 bg-[#eae6dc]/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-[12px] font-mono-num text-[#5a5952]">
                      NOW PLAYING · TRACK {String(activeChapterIdx + 1).padStart(2, '0')}
                    </p>
                    <p className="text-[15px] font-medium text-[#141413] truncate">
                      {activeChapter?.title ?? 'Select a chapter'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <AudioWaveform
                      audioElement={audioRef.current}
                      isPlaying={isPlaying}
                      progress={progress}
                    />
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <select
                        aria-label="Select library voice"
                        value={selectedVoice}
                        onChange={(e) => setSelectedVoice(e.target.value)}
                        className="flex-1 sm:flex-none h-9 px-3.5 rounded-full border border-[#d94826] bg-[#f5f3ee] text-[13px] text-[#141413] focus:outline-2 focus:outline-[#d94826]"
                      >
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      {selectedVoice !== selectedBook.voice && (
                        <button
                          type="button"
                          onClick={() => void handleApplyVoice()}
                          disabled={Boolean(revoicingJobId)}
                          className="h-9 px-3.5 rounded-full bg-[#d94826] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-60 cursor-pointer"
                        >
                          {revoicingJobId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>
                            {revoicingJobId
                              ? `Applying (${revoiceProgress ?? '...'})`
                              : 'Apply Voice'}
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center border border-[#141413]/15 rounded-full overflow-hidden bg-[#f5f3ee]">
                      {[1.0, 1.25, 1.5].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => {
                            setPlaybackRate(spd)
                            if (audioRef.current) {
                              audioRef.current.playbackRate = spd
                            }
                          }}
                          className={`h-8 px-2.5 text-[12px] font-mono-num cursor-pointer ${
                            playbackRate === spd
                              ? 'bg-[#141413] text-[#f5f3ee]'
                              : 'text-[#5a5952] hover:text-[#141413]'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Spotify-style Press-and-Drag Seek Bar with Floating Timestamp */}
                <SeekBar
                  currentTime={currentTime}
                  duration={duration || activeChapter?.duration_sec || 0}
                  onSeek={handleSeek}
                  ariaLabel="Seek chapter timeline"
                />

                {/* Live Highlighted Reading Line (Current Page + Word Sync) */}
                {timings.length > 0 && (
                  <div className="rounded-[10px] border border-[#141413]/12 bg-[#f7f3ec] p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11.5px] font-mono-num text-[#5a5952]">
                      <span className="text-[#d94826] font-medium">
                        LIVE READING LINE
                        {activeChapter && duration > 0
                          ? ` · ~P${Math.min(
                              activeChapter.end_page,
                              activeChapter.start_page +
                                Math.floor(
                                  (currentTime / duration) *
                                    (activeChapter.end_page - activeChapter.start_page + 1),
                                ),
                            )}`
                          : ''}
                      </span>
                      <span>Click any word to jump</span>
                    </div>
                    <div className="max-h-[96px] overflow-y-auto text-[14px] leading-[1.75] text-[#141413]/85 flex flex-wrap gap-x-1 gap-y-0.5">
                      {timings.map((t, idx) => {
                        const isActive = idx === activeWordIdx
                        const inCurrentLine =
                          activeWordIdx >= 0 && Math.abs(idx - activeWordIdx) <= 6
                        const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return (
                          <span
                            key={`${t.start}-${idx}`}
                            ref={isActive ? activeWordRef : undefined}
                            onClick={() => handleSeek(t.start)}
                            className={`cursor-pointer rounded-[4px] px-1 transition-colors ${
                              isActive
                                ? 'bg-[#d94826] text-white font-medium'
                                : inCurrentLine
                                  ? 'bg-[#d94826]/12 text-[#141413]'
                                  : 'hover:bg-[#d94826]/10'
                            }`}
                          >
                            {t.word}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Chapter Playlist */}
            <div className="divide-y divide-[#141413]/8 max-h-[440px] overflow-y-auto">
              {chapters.length === 0 ? (
                <div className="p-6 text-[14px] text-[#5a5952]">
                  {selectedBook.status === 'failed'
                    ? `Job failed: ${selectedBook.error ?? 'Unknown error'}`
                    : `Generating chapters (${selectedBook.done_pages} / ${selectedBook.total_pages} pages)...`}
                </div>
              ) : (
                chapters.map((ch, idx) => {
                  const isCurrent = idx === activeChapterIdx && isAudioReady
                  const syncedPageNum =
    activeWordIdx >= 0 && timings[activeWordIdx]?.page
      ? timings[activeWordIdx].page!
      : activeChapter && duration > 0
        ? Math.min(
            activeChapter.end_page,
            activeChapter.start_page +
              Math.floor(
                (currentTime / duration) *
                  (activeChapter.end_page - activeChapter.start_page + 1),
              ),
          )
        : (activeChapter?.start_page ?? 1)

  const spokenWindow =
    activeWordIdx >= 0
      ? timings
          .slice(Math.max(0, activeWordIdx - 2), activeWordIdx + 3)
          .map((t) => t.word)
      : []
  const activeWordInWindow = activeWordIdx >= 0 ? Math.min(2, activeWordIdx) : 0

  return (
                    <div
                      key={ch.audio_url}
                      className={`px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isCurrent ? 'bg-[#eef3ef]' : 'hover:bg-[#f5f3ee]/60'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={!isAudioReady}
                        onClick={() => playChapterAt(idx)}
                        className="flex items-center gap-4 min-w-0 text-left flex-1 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <span
                          className={`w-7 text-[13px] font-mono-num shrink-0 ${
                            isCurrent ? 'text-[#d94826] font-semibold' : 'text-[#5a5952]'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <p
                            className={`text-[15px] truncate ${
                              isCurrent
                                ? 'font-semibold text-[#d94826]'
                                : 'font-medium text-[#141413]'
                            }`}
                          >
                            {ch.title}
                          </p>
                          <p className="text-[12px] font-mono-num text-[#5a5952]">
                            Pages {ch.start_page}–{ch.end_page} ·{' '}
                            {formatDuration(ch.duration_sec)}
                          </p>
                        </div>
                      </button>

                      {isAudioReady && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (isCurrent && isPlaying) {
                                audioRef.current?.pause()
                                setIsPlaying(false)
                              } else {
                                playChapterAt(idx)
                              }
                            }}
                            className="h-8 px-3 rounded-full bg-[#d94826] text-white text-[12px] font-medium inline-flex items-center gap-1 hover:opacity-90 cursor-pointer"
                          >
                            {isCurrent && isPlaying ? (
                              <Pause className="w-3 h-3" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            <span>{isCurrent && isPlaying ? 'Pause' : 'Play'}</span>
                          </button>

                          <a
                            href={apiUrl(ch.audio_url)}
                            download
                            className="h-8 px-3 rounded-full border border-[#141413]/15 bg-[#f5f3ee] text-[#141413] text-[12px] font-medium inline-flex items-center gap-1 hover:border-[#d94826]"
                          >
                            <Download className="w-3 h-3" />
                            <span>MP3</span>
                          </a>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            <audio
              ref={audioRef}
              crossOrigin="anonymous"
              onLoadedMetadata={() => {
                const el = audioRef.current
                if (el && el.duration) {
                  setDuration(el.duration)
                }
              }}
              onTimeUpdate={() => {
                const el = audioRef.current
                if (el && el.duration) {
                  setCurrentTime(el.currentTime)
                  setDuration(el.duration)
                  setProgress(Math.min(100, (el.currentTime / el.duration) * 100))
                }
              }}
              onEnded={handleNextChapter}
            />
          </div>
        )}
      </div>

      {/* Local-First Zero-Quota AI Study Studio (RAG Q&A, Understand, Study Pack, Flashcards, Podcast) */}
      {selectedBook && (
        <AiStudyPanel
          jobId={selectedBook.job_id}
          title={selectedBook.title || 'Untitled Book'}
          startPage={activeChapter?.start_page ?? 1}
          endPage={activeChapter?.end_page ?? Math.max(1, selectedBook.total_pages)}
          totalPages={Math.max(1, selectedBook.total_pages)}
          chapters={chapters}
          category={selectedBook.category}
          visibility={selectedBook.visibility}
          isOwner={selectedBook.is_owner ?? true}
          onVisibilityChange={(next, nextCat) => {
            setBooks((prev) =>
              prev.map((b) =>
                b.job_id === selectedBook.job_id
                  ? { ...b, visibility: next, category: nextCat || b.category }
                  : b,
              ),
            )
          }}
          onPauseAudiobook={() => {
            const el = audioRef.current
            if (el && !el.paused) {
              el.pause()
              setIsPlaying(false)
              return true
            }
            return false
          }}
          onResumeAudiobook={() => {
            const el = audioRef.current
            if (el && el.src) {
              void el.play().then(() => setIsPlaying(true)).catch(() => {})
            }
          }}
        />
      )}

      {/* Mobile Full-Viewport Split Reader (PDF pinned top 65%, Controls docked bottom 35%) */}
      {showPdfSide && selectedBook?.pdf_available && (
        <div className="lg:hidden fixed inset-0 z-40 bg-[#f5f3ee] flex flex-col h-[100dvh]">
          <div className="flex-1 min-h-0">
            <PdfHighlightViewer
              jobId={selectedBook.job_id}
              pdfUrl={selectedBook.pdf_url}
              title={selectedBook.title || 'Untitled Book'}
              totalPages={selectedBook.total_pages}
              syncedPageNum={syncedPageNum}
              spokenWindow={spokenWindow}
              activeWordInWindow={activeWordInWindow}
              onShowHistory={() => setShowPdfSide(false)}
              fillHeight
            />
          </div>

          {isAudioReady && chapters.length > 0 && (
            <div className="shrink-0 bg-[#191512] text-[#f5f3ee] border-t border-white/12 px-4 py-3 space-y-2.5">
              {/* Current Spoken Phrase Preview */}
              {spokenWindow.length > 0 && (
                <p className="text-[12.5px] font-mono-num text-[#f5f3ee]/90 truncate">
                  <span className="text-[#86efac] mr-1.5">P{syncedPageNum}:</span>
                  {spokenWindow.join(' ')}
                </p>
              )}

              <SeekBar
                currentTime={currentTime}
                duration={duration || activeChapter?.duration_sec || 0}
                onSeek={handleSeek}
                ariaLabel="Reader seek timeline"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#a19e96] truncate max-w-[110px]">
                  {activeChapter?.title ?? 'Track'}
                </span>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handlePrevChapter}
                    aria-label="Previous chapter"
                    className="h-9 w-9 rounded-full border border-white/15 inline-flex items-center justify-center"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(-15)}
                    aria-label="Back 15s"
                    className="h-9 px-2.5 rounded-full border border-white/15 text-[11px] font-mono-num inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>15</span>
                  </button>
                  <button
                    type="button"
                    onClick={togglePlayAlbum}
                    className="h-9 px-4 rounded-full bg-[#d94826] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isPlaying ? 'Pause' : 'Play'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(15)}
                    aria-label="Forward 15s"
                    className="h-9 px-2.5 rounded-full border border-white/15 text-[11px] font-mono-num inline-flex items-center gap-1"
                  >
                    <span>15</span>
                    <RotateCw className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextChapter}
                    aria-label="Next chapter"
                    className="h-9 w-9 rounded-full border border-white/15 inline-flex items-center justify-center"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
