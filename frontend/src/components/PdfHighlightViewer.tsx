import { useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch, apiUrl } from '../lib/api'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Highlighter,
  LocateFixed,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { PdfPageLayout, PdfWordBox } from '../types'

interface PdfHighlightViewerProps {
  jobId: string
  pdfUrl?: string | null
  title: string
  totalPages: number
  syncedPageNum: number
  spokenWindow: string[]
  activeWordInWindow: number
  onShowHistory: () => void
  fillHeight?: boolean
}

function normWord(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '')
}

function findBestPhraseMatch(
  layoutWords: PdfWordBox[],
  spokenWindow: string[],
  activeOffset: number,
  hintIdx: number,
): { startIdx: number; endIdx: number; focusIdx: number } | null {
  const cleanWindow = spokenWindow.map(normWord).filter(Boolean)
  if (cleanWindow.length === 0 || layoutWords.length === 0) return null

  const activeNorm = normWord(spokenWindow[activeOffset] ?? '')
  const normLayout = layoutWords.map((w) => normWord(w.text))

  const needles: string[][] = []
  if (cleanWindow.length >= 3) {
    needles.push(cleanWindow.slice(0, 3))
  }
  if (cleanWindow.length >= 2) {
    needles.push(cleanWindow.slice(0, 2))
    needles.push(cleanWindow.slice(-2))
  }
  if (activeNorm && activeNorm.length >= 3) {
    needles.push([activeNorm])
  }

  for (const needle of needles) {
    const k = needle.length
    let bestIdx = -1
    let bestDist = Infinity

    for (let i = 0; i <= normLayout.length - k; i++) {
      let matched = true
      for (let j = 0; j < k; j++) {
        if (normLayout[i + j] !== needle[j]) {
          matched = false
          break
        }
      }
      if (matched) {
        const dist = Math.abs(i - hintIdx)
        if (dist < bestDist) {
          bestDist = dist
          bestIdx = i
        }
      }
    }

    if (bestIdx !== -1) {
      let focusIdx = bestIdx
      if (activeNorm) {
        for (let j = bestIdx; j < bestIdx + k; j++) {
          if (normLayout[j] === activeNorm) {
            focusIdx = j
            break
          }
        }
      }
      return { startIdx: bestIdx, endIdx: bestIdx + k - 1, focusIdx }
    }
  }

  return null
}

export function PdfHighlightViewer({
  jobId,
  pdfUrl,
  title,
  totalPages,
  syncedPageNum,
  spokenWindow,
  activeWordInWindow,
  onShowHistory,
  fillHeight = false,
}: PdfHighlightViewerProps) {
  const [pageNum, setPageNum] = useState(syncedPageNum)
  const [autoFollow, setAutoFollow] = useState(true)
  const [zoomPct, setZoomPct] = useState(100)
  const [viewerMode, setViewerMode] = useState<'highlight' | 'native'>('highlight')
  const [layout, setLayout] = useState<PdfPageLayout | null>(null)
  const lastMatchIdxRef = useRef(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const focusBoxRef = useRef<HTMLDivElement | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (autoFollow && syncedPageNum >= 1 && syncedPageNum <= totalPages) {
      setPageNum(syncedPageNum)
    }
  }, [syncedPageNum, autoFollow, totalPages])

  useEffect(() => {
    lastMatchIdxRef.current = 0
    if (viewerMode !== 'highlight') return

    let cancelled = false
    const fetchLayout = async () => {
      try {
        const res = await apiFetch(`/api/jobs/${jobId}/page/${pageNum}/layout`)
        if (!res.ok) {
          if (!cancelled) setLayout(null)
          return
        }
        const data: PdfPageLayout = await res.json()
        if (!cancelled) setLayout(data)
      } catch {
        if (!cancelled) setLayout(null)
      }
    }
    void fetchLayout()
    return () => {
      cancelled = true
    }
  }, [jobId, pageNum, viewerMode])

  const match = useMemo(() => {
    if (!layout || spokenWindow.length === 0) return null
    const found = findBestPhraseMatch(
      layout.words,
      spokenWindow,
      activeWordInWindow,
      lastMatchIdxRef.current,
    )
    if (found) {
      lastMatchIdxRef.current = found.focusIdx
    }
    return found
  }, [layout, spokenWindow, activeWordInWindow])

  // Smoothly scroll ONLY inside the PDF container, and ONLY when autoFollow is active
  useEffect(() => {
    if (!autoFollow || !match || !focusBoxRef.current || !scrollContainerRef.current) {
      return
    }
    const container = scrollContainerRef.current
    const box = focusBoxRef.current
    const containerRect = container.getBoundingClientRect()
    const boxRect = box.getBoundingClientRect()

    const margin = 70
    const isAbove = boxRect.top < containerRect.top + margin
    const isBelow = boxRect.bottom > containerRect.bottom - margin
    if (isAbove || isBelow) {
      const targetTop =
        container.scrollTop +
        (boxRect.top - containerRect.top) -
        container.clientHeight * 0.35
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
    }
  }, [match?.focusIdx, autoFollow])

  return (
    <div
      className={`bg-[#f7f3ec] border border-[#141413]/12 overflow-hidden flex flex-col ${
        fillHeight ? 'h-full rounded-none border-0' : 'rounded-[16px]'
      }`}
    >
      {/* Header Toolbar */}
      <div className="px-4 py-3 border-b border-[#141413]/10 bg-[#eae6dc]/45 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-4 h-4 text-[#d94826] shrink-0" />
          <span className="font-display text-[14.5px] font-medium text-[#141413] truncate max-w-[160px]">
            {title}.pdf
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Page Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setAutoFollow(false)
                setPageNum((p) => Math.max(1, p - 1))
              }}
              disabled={pageNum <= 1}
              aria-label="Previous PDF page"
              className="h-7 w-7 rounded-full border border-[#141413]/15 bg-[#f5f3ee] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[12px] font-mono-num text-[#141413]">
              P{pageNum}/{totalPages}
            </span>
            <button
              type="button"
              onClick={() => {
                setAutoFollow(false)
                setPageNum((p) => Math.min(totalPages, p + 1))
              }}
              disabled={pageNum >= totalPages}
              aria-label="Next PDF page"
              className="h-7 w-7 rounded-full border border-[#141413]/15 bg-[#f5f3ee] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Zoom Controls (for Highlighted PDF) */}
          {viewerMode === 'highlight' && (
            <div className="flex items-center gap-1 border border-[#141413]/15 rounded-full bg-[#f5f3ee] px-1">
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.max(60, z - 20))}
                disabled={zoomPct <= 60}
                title="Zoom out"
                aria-label="Zoom out"
                className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#141413] disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomPct(100)}
                title="Reset zoom"
                className="px-1 text-[11.5px] font-mono-num text-[#141413] cursor-pointer"
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.min(220, z + 20))}
                disabled={zoomPct >= 220}
                title="Zoom in"
                aria-label="Zoom in"
                className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#141413] disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Auto-Follow Toggle */}
          {viewerMode === 'highlight' && (
            <button
              type="button"
              onClick={() => setAutoFollow((f) => !f)}
              title="Toggle auto-scroll with audio"
              className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 border cursor-pointer ${
                autoFollow
                  ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                  : 'bg-[#fef3c7] text-[#92400e] border-[#d97706]/30'
              }`}
            >
              <LocateFixed className="w-3 h-3" />
              <span>{autoFollow ? 'Following' : 'Follow Audio'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setViewerMode((m) => (m === 'highlight' ? 'native' : 'highlight'))
            }
            className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 border cursor-pointer ${
              viewerMode === 'highlight'
                ? 'bg-[#d94826] text-white border-[#d94826]'
                : 'bg-[#f5f3ee] text-[#141413] border-[#141413]/15'
            }`}
          >
            <Highlighter className="w-3 h-3" />
            <span>{viewerMode === 'highlight' ? 'Synced' : 'Native PDF'}</span>
          </button>

          <button
            type="button"
            onClick={onShowHistory}
            className="text-[12px] font-medium text-[#d94826] hover:underline cursor-pointer"
          >
            History
          </button>
        </div>
      </div>

      {/* Viewer Body */}
      {viewerMode === 'native' ? (
        <iframe
          key={`${jobId}-${pageNum}`}
          title={`PDF Preview - ${title}`}
          src={`${apiUrl(pdfUrl || `/api/jobs/${jobId}/pdf`)}#page=${pageNum}`}
          className={`w-full bg-white ${
            fillHeight ? 'flex-1 min-h-0' : 'h-[460px] md:h-[640px]'
          }`}
        />
      ) : (
        <div
          ref={scrollContainerRef}
          onWheel={() => {
            if (autoFollow) setAutoFollow(false)
          }}
          onTouchStart={(e) => {
            if (autoFollow) setAutoFollow(false)
            const t = e.touches[0]
            if (t) {
              touchStartRef.current = { x: t.clientX, y: t.clientY }
            }
          }}
          onTouchEnd={(e) => {
            const start = touchStartRef.current
            touchStartRef.current = null
            if (!start || zoomPct > 105) return
            const t = e.changedTouches[0]
            if (!t) return
            const dx = t.clientX - start.x
            const dy = t.clientY - start.y
            if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
              setAutoFollow(false)
              if (dx < 0) {
                setPageNum((p) => Math.min(totalPages, p + 1))
              } else {
                setPageNum((p) => Math.max(1, p - 1))
              }
            }
          }}
          className={`overflow-auto bg-[#ded8ce] p-2 sm:p-3 ${
            fillHeight ? 'flex-1 min-h-0' : 'h-[460px] md:h-[640px]'
          }`}
        >
          <div
            className="relative mx-auto bg-white shadow-sm rounded-[4px] overflow-hidden transition-[width] duration-150"
            style={{ width: `${zoomPct}%`, minWidth: zoomPct < 100 ? `${zoomPct}%` : undefined }}
          >
            <img
              src={apiUrl(
                pdfUrl && pdfUrl.includes('token=')
                  ? `/api/jobs/${jobId}/page/${pageNum}/image?token=${encodeURIComponent(new URLSearchParams(pdfUrl.split('?', 2)[1]).get('token') || '')}`
                  : `/api/jobs/${jobId}/page/${pageNum}/image`,
              )}
              alt={`PDF Page ${pageNum}`}
              className="w-full h-auto block select-none"
            />
            {layout && match && (
              <div className="pointer-events-none absolute inset-0">
                {layout.words
                  .slice(match.startIdx, match.endIdx + 1)
                  .map((box, offset) => {
                    const globalIdx = match.startIdx + offset
                    const isFocus = globalIdx === match.focusIdx
                    return (
                      <div
                        key={`${pageNum}-${globalIdx}`}
                        ref={isFocus ? focusBoxRef : undefined}
                        style={{
                          left: `${(box.x0 / layout.width) * 100}%`,
                          top: `${(box.y0 / layout.height) * 100}%`,
                          width: `${((box.x1 - box.x0) / layout.width) * 100}%`,
                          height: `${((box.y1 - box.y0) / layout.height) * 100}%`,
                        }}
                        className={`absolute rounded-[2px] transition-all duration-150 ${
                          isFocus
                            ? 'bg-[#f59e0b]/45 ring-2 ring-[#d97706]'
                            : 'bg-[#d94826]/25 ring-1 ring-[#d94826]/40'
                        }`}
                      />
                    )
                  })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
