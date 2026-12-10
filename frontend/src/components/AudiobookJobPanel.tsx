import { useEffect, useRef, useState } from 'react'
import { BookAudio, Download, Loader2, Play, RotateCcw } from 'lucide-react'
import type { AudiobookChapter, AudiobookJobStatus } from '../types'
import { apiUrl, formatNetworkError } from '../lib/api'

interface AudiobookJobPanelProps {
  pdfFile: File | null
  totalPagesHint: number
  voice: string
  rate: string
  activeChapterUrl: string | null
  onPlayChapter: (chapter: AudiobookChapter) => void
  onJobCompleted?: (job: AudiobookJobStatus) => void
  onJobProgress?: (job: AudiobookJobStatus) => void
}

function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  const mins = Math.floor(total / 60)
  const rem = total % 60
  return `${mins}:${rem.toString().padStart(2, '0')}`
}

export function AudiobookJobPanel({
  pdfFile,
  totalPagesHint,
  voice,
  rate,
  activeChapterUrl,
  onPlayChapter,
  onJobCompleted,
  onJobProgress,
}: AudiobookJobPanelProps) {
  const [job, setJob] = useState<AudiobookJobStatus | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lastAutoStartedFileRef = useRef<File | null>(null)

  useEffect(() => {
    setJob(null)
    setError(null)
    if (pdfFile && lastAutoStartedFileRef.current !== pdfFile) {
      lastAutoStartedFileRef.current = pdfFile
      void startJob()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfFile])

  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'failed') {
      return
    }
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(apiUrl(`/api/jobs/${job.job_id}`))
        if (!res.ok) {
          throw new Error('Failed to fetch audiobook job status')
        }
        const next: AudiobookJobStatus = await res.json()
        setJob(next)
        onJobProgress?.(next)
        if (next.status === 'done') {
          onJobCompleted?.(next)
        } else if (next.status === 'failed') {
          setError(next.error || 'Audiobook generation failed')
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Polling error')
      }
    }, 1500)

    return () => window.clearInterval(timer)
  }, [job])

  const startJob = async () => {
    if (!pdfFile) {
      setError('Re-upload your PDF to generate a full-book chapter audiobook.')
      return
    }
    setStarting(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('file', pdfFile)
      formData.append('voice', voice)
      formData.append('rate', rate)
      const res = await fetch(apiUrl('/api/jobs/audiobook'), {
        method: 'POST',
        body: formData,
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: 'Failed to start job' }))
        throw new Error(errBody.detail || 'Failed to start audiobook job')
      }
      const { job_id }: { job_id: string } = await res.json()
      setJob({
        job_id,
        title: pdfFile.name.replace(/\.pdf$/i, ''),
        status: 'queued',
        progress: 0,
        done_pages: 0,
        total_pages: totalPagesHint,
        voice,
        rate,
        error: null,
        chapters: [],
        skipped_pages: [],
      })
    } catch (err) {
      setError(formatNetworkError(err, 'Unable to start audiobook job'))
    } finally {
      setStarting(false)
    }
  }

  const isRunning = job?.status === 'queued' || job?.status === 'running'

  return (
    <div className="px-6 py-4 border-t border-[#22261f]/10 bg-[#efe9e0]/50 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[14px] font-medium text-[#22261f]">
            Full-Book Chapter Audiobook ({totalPagesHint} pages)
          </p>
          <p className="text-[13px] text-[#5a5c53]">
            Background synthesis with automatic chapter detection &amp; page-level resume cache
          </p>
        </div>

        <button
          type="button"
          onClick={() => void startJob()}
          disabled={starting || isRunning || !pdfFile}
          className="h-10 px-5 rounded-full bg-[#22261f] text-[#efe9e0] text-[14px] font-medium inline-flex items-center gap-2 hover:bg-[#2e5b44] transition-colors disabled:opacity-55 cursor-pointer"
        >
          {starting || isRunning ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <BookAudio className="w-4 h-4" />
          )}
          <span>
            {starting
              ? 'Uploading...'
              : isRunning
                ? `Synthesizing ${job?.done_pages ?? 0} / ${job?.total_pages ?? totalPagesHint}`
                : job?.status === 'done'
                  ? 'Regenerate Chapters'
                  : 'Generate Full Audiobook'}
          </span>
        </button>
      </div>

      {/* Progress Bar */}
      {isRunning && job && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[13px] font-mono-num text-[#5a5c53]">
            <span>
              Status: {job.status} · {job.done_pages} / {job.total_pages} pages
            </span>
            <span>{job.progress}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#22261f]/10 overflow-hidden">
            <div
              className="h-full bg-[#2e5b44] transition-all duration-300"
              style={{ width: `${job.progress}%` }}
            />
          </div>
        </div>
      )}

      {/* Error + Retry */}
      {error && (
        <div className="p-3 rounded-[10px] bg-[#fef2f2] border border-[#dc2626]/20 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#991b1b]">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void startJob()}
            className="h-8 px-3.5 rounded-full bg-[#991b1b] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retry (Resumes Cache)</span>
          </button>
        </div>
      )}

      {/* Chapter List */}
      {job?.status === 'done' && job.chapters.length > 0 && (
        <div className="space-y-2">
          {job.skipped_pages.length > 0 && (
            <p className="text-[12px] text-[#5a5c53]">
              Note: skipped {job.skipped_pages.length} unreadable/failed page(s):{' '}
              {job.skipped_pages.join(', ')}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {job.chapters.map((ch) => {
              const isActive = activeChapterUrl === ch.audio_url
              return (
                <div
                  key={ch.audio_url}
                  className={`p-3 rounded-[10px] border flex items-center justify-between gap-3 ${
                    isActive
                      ? 'border-[#2e5b44] bg-[#eef3ef]'
                      : 'border-[#22261f]/10 bg-[#f7f3ec]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-[#22261f] truncate">
                      {ch.title}
                    </p>
                    <p className="text-[12px] font-mono-num text-[#5a5c53]">
                      Pages {ch.start_page}–{ch.end_page} · {formatDuration(ch.duration_sec)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayChapter(ch)}
                      className="h-8 px-3 rounded-full bg-[#2e5b44] text-white text-[12px] font-medium inline-flex items-center gap-1 hover:opacity-90 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Play</span>
                    </button>
                    <a
                      href={apiUrl(ch.audio_url)}
                      download
                      className="h-8 px-3 rounded-full border border-[#22261f]/15 bg-[#efe9e0] text-[#22261f] text-[12px] font-medium inline-flex items-center gap-1 hover:border-[#2e5b44]"
                    >
                      <Download className="w-3 h-3" />
                      <span>MP3</span>
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
