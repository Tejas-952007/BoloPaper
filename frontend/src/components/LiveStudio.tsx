import { useEffect, useRef, useState } from 'react'
import { apiFetch, apiUrl } from '../lib/api'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Filter,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
} from 'lucide-react'
import { AudioWaveform } from './AudioWaveform'
import { AudiobookJobPanel } from './AudiobookJobPanel'
import { SeekBar } from './SeekBar'
import type {
  AudiobookChapter,
  AudiobookJobStatus,
  PageResult,
  VoiceOption,
  WordTiming,
} from '../types'

interface LiveStudioProps {
  filename: string
  pdfFile: File | null
  totalPages: number
  pages: PageResult[]
  voices: VoiceOption[]
  onJobCompleted?: (job: AudiobookJobStatus) => void
  onJobProgress?: (job: AudiobookJobStatus) => void
}

const SPEED_OPTIONS = [
  { label: '0.9x', rate: '-10%', playback: 0.9 },
  { label: '1.0x', rate: '+0%', playback: 1.0 },
  { label: '1.25x', rate: '+25%', playback: 1.25 },
  { label: '1.5x', rate: '+50%', playback: 1.5 },
]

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

export function LiveStudio({
  filename,
  pdfFile,
  totalPages,
  pages,
  voices,
  onJobCompleted,
  onJobProgress,
}: LiveStudioProps) {
  const [activePageNum, setActivePageNum] = useState(1)
  const [extraPages, setExtraPages] = useState<Record<number, PageResult>>({})
  const [loadingPage, setLoadingPage] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [selectedSegIdx, setSelectedSegIdx] = useState<number | null>(null)
  const [mathOnly, setMathOnly] = useState(false)
  const [showPdfPreview, setShowPdfPreview] = useState(false)
  const [voice, setVoice] = useState('en-US-AriaNeural')
  const [speedIdx, setSpeedIdx] = useState(1)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [activeChapterTitle, setActiveChapterTitle] = useState<string | null>(null)
  const [timings, setTimings] = useState<WordTiming[]>([])
  const [activeWordIdx, setActiveWordIdx] = useState(-1)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isSynthesizing, setIsSynthesizing] = useState(false)
  const [ttsError, setTtsError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const activeWordRef = useRef<HTMLSpanElement | null>(null)

  const page =
    activePageNum <= pages.length
      ? pages[activePageNum - 1]
      : (extraPages[activePageNum] ?? pages[0])

  useEffect(() => {
    setActivePageNum(1)
    setExtraPages({})
    setActiveJobId(null)
    setSelectedSegIdx(null)
    setAudioUrl(null)
    setActiveChapterTitle(null)
    setTimings([])
    setActiveWordIdx(-1)
    setIsPlaying(false)
    setProgress(0)
  }, [filename])

  useEffect(() => {
    setSelectedSegIdx(null)
    setAudioUrl(null)
    setActiveChapterTitle(null)
    setTimings([])
    setActiveWordIdx(-1)
    setIsPlaying(false)
    setProgress(0)
    if (audioRef.current) {
      audioRef.current.pause()
    }
  }, [activePageNum])

  const selectPageNumber = async (targetPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, targetPage))
    setActivePageNum(clamped)
    if (clamped <= pages.length || extraPages[clamped] || !activeJobId) {
      return
    }
    setLoadingPage(true)
    try {
      const res = await apiFetch(`/api/jobs/${activeJobId}/page/${clamped}`)
      if (res.ok) {
        const fetched: PageResult = await res.json()
        setExtraPages((prev) => ({ ...prev, [clamped]: fetched }))
      }
    } finally {
      setLoadingPage(false)
    }
  }

  // Fetch word-level timings whenever audioUrl changes; silent fallback if missing
  useEffect(() => {
    if (!audioUrl) {
      setTimings([])
      setActiveWordIdx(-1)
      return
    }
    const audioFilename = audioUrl.split('?', 1)[0].split('/').pop()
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
    return () => {
      cancelled = true
    }
  }, [audioUrl])

  // requestAnimationFrame word highlight sync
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
    return () => window.cancelAnimationFrame(rafId)
  }, [isPlaying, timings])

  // Keep active word scrolled into view
  useEffect(() => {
    if (activeWordIdx >= 0 && activeWordRef.current) {
      activeWordRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeWordIdx])

  const playUrl = (url: string) => {
    setAudioUrl(url)
    requestAnimationFrame(() => {
      if (audioRef.current) {
        audioRef.current.load()
        audioRef.current.playbackRate = SPEED_OPTIONS[speedIdx].playback
        audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {})
      }
    })
  }

  const synthesizeAndPlay = async (textToSpeak: string) => {
    if (!textToSpeak.trim()) return
    setTtsError(null)
    setActiveChapterTitle(null)
    setIsSynthesizing(true)
    try {
      const res = await apiFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToSpeak.slice(0, 4500),
          voice,
          rate: SPEED_OPTIONS[speedIdx].rate,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: 'TTS failed' }))
        throw new Error(err.detail || 'TTS synthesis failed')
      }
      const data: { audio_url: string } = await res.json()
      playUrl(apiUrl(data.audio_url))
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Unable to generate audio')
    } finally {
      setIsSynthesizing(false)
    }
  }

  const handlePlayChapter = (chapter: AudiobookChapter) => {
    setTtsError(null)
    setActiveChapterTitle(chapter.title)
    playUrl(apiUrl(chapter.audio_url))
  }

  const handleSeekWord = (startSec: number) => {
    const el = audioRef.current
    if (!el) return
    el.currentTime = startSec
    if (!isPlaying) {
      el.play().then(() => setIsPlaying(true)).catch(() => {})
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

  const handleTogglePlay = () => {
    if (!page) return
    if (audioUrl && audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause()
        setIsPlaying(false)
      } else {
        audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {})
      }
      return
    }
    const text =
      selectedSegIdx !== null && page.segments[selectedSegIdx]
        ? page.segments[selectedSegIdx].spoken
        : page.spoken_text
    void synthesizeAndPlay(text)
  }

  if (!page) return null

  const visibleSegments = page.segments
    .map((seg, originalIdx) => ({ ...seg, originalIdx }))
    .filter((seg) => (mathOnly ? seg.kind === 'math' : true))
    .slice(0, 30)

  return (
    <div className="bg-[#f7f3ec] border border-[#141413]/12 rounded-[16px] overflow-hidden">
      {/* Studio Toolbar */}
      <div className="px-6 py-4 border-b border-[#141413]/10 bg-[#eae6dc]/45 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#141413] text-[#f5f3ee] text-[12px] font-mono-num">
            PDF
          </span>
          <span className="text-[15px] font-medium text-[#141413] truncate max-w-[260px]">
            {filename}
          </span>
          <span className="text-[13px] text-[#5a5952] font-mono-num">
            {page.word_count} words · {page.math_count} math
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeJobId && (
            <button
              type="button"
              onClick={() => setShowPdfPreview((prev) => !prev)}
              className={`h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                showPdfPreview
                  ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                  : 'bg-[#f5f3ee] text-[#141413] border-[#141413]/15 hover:border-[#141413]/40'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{showPdfPreview ? 'PDF Page View' : 'Show PDF Page'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMathOnly((prev) => !prev)}
            className={`h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
              mathOnly
                ? 'bg-[#d94826] text-white border-[#d94826]'
                : 'bg-[#f5f3ee] text-[#141413] border-[#141413]/15 hover:border-[#141413]/40'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>{mathOnly ? 'Math Only' : 'All Segments'}</span>
          </button>

          {/* Page Selector (P1..PN) */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void selectPageNumber(activePageNum - 1)}
              disabled={activePageNum <= 1 || loadingPage}
              aria-label="Previous page"
              className="h-8 w-8 rounded-full border border-[#141413]/15 bg-[#f5f3ee] inline-flex items-center justify-center text-[#141413] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <select
              aria-label="Jump to page"
              value={activePageNum}
              onChange={(e) => void selectPageNumber(Number(e.target.value))}
              className="h-8 px-2.5 rounded-full border border-[#141413]/15 bg-[#141413] text-[#f5f3ee] text-[13px] font-mono-num cursor-pointer"
            >
              {Array.from(
                { length: activeJobId ? totalPages : pages.length },
                (_, i) => i + 1,
              ).map((num) => (
                <option key={num} value={num}>
                  P{num} / {activeJobId ? totalPages : pages.length}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void selectPageNumber(activePageNum + 1)}
              disabled={
                activePageNum >= (activeJobId ? totalPages : pages.length) || loadingPage
              }
              aria-label="Next page"
              className="h-8 w-8 rounded-full border border-[#141413]/15 bg-[#f5f3ee] inline-flex items-center justify-center text-[#141413] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Full-Book Background Job + Chapter List (prominently placed at top) */}
      <AudiobookJobPanel
        pdfFile={pdfFile}
        totalPagesHint={totalPages}
        voice={voice}
        rate={SPEED_OPTIONS[speedIdx].rate}
        activeChapterUrl={audioUrl}
        onPlayChapter={handlePlayChapter}
        onJobCompleted={(job) => {
          setActiveJobId(job.job_id)
          onJobCompleted?.(job)
        }}
        onJobProgress={(job) => {
          setActiveJobId(job.job_id)
          onJobProgress?.(job)
        }}
      />

      {/* Split Reader Frame */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#141413]/10">
        {/* Left: Visual PDF Page Preview OR Source Segments */}
        <div className="p-6 max-h-[460px] overflow-y-auto space-y-3">
          {showPdfPreview && activeJobId ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-medium text-[#5a5952]">
                  PDF Page {activePageNum} Preview
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPdfPreview(false)}
                  className="text-[13px] font-medium text-[#d94826] hover:underline cursor-pointer"
                >
                  Back to text blocks
                </button>
              </div>
              <iframe
                key={`${activeJobId}-${activePageNum}`}
                title={`PDF Page ${activePageNum}`}
                src={apiUrl(`/api/jobs/${activeJobId}/pdf#page=${activePageNum}`)}
                className="w-full h-[390px] rounded-[8px] border border-[#141413]/12 bg-white"
              />
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-medium text-[#5a5952]">
                  Extracted Document Segments (click any block to hear)
                </h3>
                {selectedSegIdx !== null && (
                  <button
                    type="button"
                    onClick={() => setSelectedSegIdx(null)}
                    className="text-[13px] font-medium text-[#d94826] hover:underline cursor-pointer"
                  >
                    Full page
                  </button>
                )}
              </div>

              {visibleSegments.length === 0 ? (
                <div className="py-12 text-center text-[14px] text-[#5a5952]">
                  No math-heavy segments detected on this page. Switch to &ldquo;All Segments&rdquo;.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleSegments.map((seg) => {
                    const isSelected = selectedSegIdx === seg.originalIdx
                    const isMath = seg.kind === 'math'
                    return (
                      <button
                        key={`${page.page_number}-${seg.originalIdx}`}
                        type="button"
                        onClick={() => {
                          setSelectedSegIdx(seg.originalIdx)
                          setAudioUrl(null)
                          void synthesizeAndPlay(seg.spoken)
                        }}
                        className={`w-full text-left p-3.5 rounded-[10px] border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#d94826] bg-[#d94826]/8'
                            : isMath
                              ? 'border-[#d94826]/30 bg-[#eef3ef] hover:border-[#d94826]/60'
                              : 'border-[#141413]/10 bg-[#f5f3ee]/55 hover:border-[#141413]/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span
                            className={`text-[11px] font-mono-num uppercase tracking-wider px-2 py-0.5 rounded-full ${
                              isMath
                                ? 'bg-[#d94826]/15 text-[#d94826] font-medium'
                                : 'bg-[#141413]/8 text-[#5a5952]'
                            }`}
                          >
                            {isMath ? 'Formula / Math' : 'Prose'}
                          </span>
                          <Volume2 className="w-3.5 h-3.5 text-[#5a5952]" />
                        </div>
                        <p className="text-[14px] leading-relaxed text-[#141413] break-words">
                          {seg.original}
                        </p>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Normalized Spoken English (Word-level sync when timings available) */}
        <div className="p-6 max-h-[430px] overflow-y-auto bg-[#f5f3ee]/40">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[13px] font-medium text-[#5a5952]">
              {activeChapterTitle
                ? `Playing Chapter: ${activeChapterTitle}`
                : 'Spoken English Output (TTS Input)'}
            </h3>
            {timings.length > 0 && (
              <span className="text-[12px] font-mono-num text-[#d94826]">
                Click any word to seek
              </span>
            )}
          </div>

          {timings.length > 0 ? (
            <div className="text-[15px] leading-[1.8] text-[#141413]/90 flex flex-wrap gap-x-1.5 gap-y-1">
              {timings.map((t, idx) => {
                const isActive = idx === activeWordIdx
                return (
                  <span
                    key={`${t.start}-${idx}`}
                    ref={isActive ? activeWordRef : undefined}
                    onClick={() => handleSeekWord(t.start)}
                    className={`cursor-pointer rounded-[4px] px-1 transition-colors ${
                      isActive
                        ? 'bg-[#d94826]/22 text-[#141413] font-medium'
                        : 'hover:bg-[#d94826]/10'
                    }`}
                  >
                    {t.word}
                  </span>
                )
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSegments.map((seg) => {
                const isSelected = selectedSegIdx === seg.originalIdx
                return (
                  <p
                    key={`spoken-${page.page_number}-${seg.originalIdx}`}
                    className={`text-[15px] leading-[1.65] transition-colors rounded-[8px] px-3 py-1.5 ${
                      isSelected
                        ? 'bg-[#d94826]/15 text-[#141413] font-medium'
                        : seg.kind === 'math'
                          ? 'text-[#d94826] bg-[#d94826]/[0.06]'
                          : 'text-[#141413]/85'
                    }`}
                  >
                    {seg.spoken}
                  </p>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Audio Control Bar + Skip + Clickable Seek Bar + Live Waveform */}
      <div className="px-6 py-4 border-t border-[#141413]/10 bg-[#f7f3ec] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="flex items-center justify-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handleSkipSeconds(-15)}
                disabled={!audioUrl}
                title="Back 15 seconds"
                className="h-10 px-3 rounded-full border border-[#141413]/15 bg-[#f5f3ee] text-[#141413] text-[12px] font-mono-num inline-flex items-center gap-1 hover:border-[#d94826] disabled:opacity-45 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>15s</span>
              </button>

              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={isSynthesizing}
                className="h-11 px-5 sm:px-6 rounded-full bg-[#d94826] text-white text-[14px] sm:text-[15px] font-medium inline-flex items-center justify-center gap-2 hover:-translate-y-0.5 active:translate-y-0 transition-transform disabled:opacity-60 cursor-pointer flex-1 sm:flex-none"
              >
                {isSynthesizing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>
                  {isSynthesizing
                    ? 'Synthesizing...'
                    : isPlaying
                      ? 'Pause'
                      : activeChapterTitle
                        ? 'Resume Chapter'
                        : selectedSegIdx !== null
                          ? 'Play Segment'
                          : `Play Page ${page.page_number}`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSkipSeconds(15)}
                disabled={!audioUrl}
                title="Forward 15 seconds"
                className="h-10 px-3 rounded-full border border-[#141413]/15 bg-[#f5f3ee] text-[#141413] text-[12px] font-mono-num inline-flex items-center gap-1 hover:border-[#d94826] disabled:opacity-45 cursor-pointer shrink-0"
              >
                <span>15s</span>
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <select
              aria-label="Select neural voice"
              value={voice}
              onChange={(e) => {
                setVoice(e.target.value)
                setAudioUrl(null)
              }}
              className="w-full sm:w-auto h-10 px-4 rounded-full border border-[#141413]/15 bg-[#f5f3ee] text-[14px] text-[#141413] focus:outline-2 focus:outline-[#d94826]"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>

            <div className="flex items-center border border-[#141413]/15 rounded-full overflow-hidden bg-[#f5f3ee]">
              {SPEED_OPTIONS.map((opt, idx) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    setSpeedIdx(idx)
                    setAudioUrl(null)
                    if (audioRef.current) {
                      audioRef.current.playbackRate = opt.playback
                    }
                  }}
                  className={`h-9 px-3 text-[13px] font-mono-num cursor-pointer ${
                    idx === speedIdx
                      ? 'bg-[#141413] text-[#f5f3ee]'
                      : 'bg-transparent text-[#5a5952] hover:text-[#141413]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <AudioWaveform
              audioElement={audioRef.current}
              isPlaying={isPlaying}
              progress={progress}
            />
            {audioUrl && (
              <a
                href={audioUrl}
                download
                className="h-10 px-4 rounded-full border border-[#d94826]/35 bg-[#eef3ef] inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#d94826] hover:bg-[#d94826] hover:text-white transition-colors shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Download MP3</span>
              </a>
            )}
          </div>
        </div>

        {/* Spotify-style Press-and-Drag Seek Bar with Floating Timestamp */}
        {audioUrl && (
          <SeekBar
            currentTime={currentTime}
            duration={duration}
            onSeek={handleSeek}
            ariaLabel="Seek audio timeline"
          />
        )}

        <audio
          ref={audioRef}
          crossOrigin="anonymous"
          src={audioUrl ?? undefined}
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
          onEnded={() => {
            setIsPlaying(false)
            setProgress(100)
          }}
        />
      </div>

      {ttsError && (
        <div className="px-6 py-2.5 bg-[#fef2f2] border-t border-[#dc2626]/20 text-[13px] text-[#991b1b]">
          {ttsError}
        </div>
      )}
    </div>
  )
}
