import { useRef, useState } from 'react'

interface SeekBarProps {
  currentTime: number
  duration: number
  onSeek: (timeSec: number) => void
  ariaLabel?: string
}

export function formatTime(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const rem = total % 60
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`
  }
  return `${mins}:${rem.toString().padStart(2, '0')}`
}

export function SeekBar({
  currentTime,
  duration,
  onSeek,
  ariaLabel = 'Audio seek timeline',
}: SeekBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [previewRatio, setPreviewRatio] = useState<number | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)

  const calcRatio = (clientX: number): number => {
    const el = trackRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }

  const activeRatio =
    isDragging && previewRatio !== null
      ? previewRatio
      : duration > 0
        ? Math.max(0, Math.min(1, currentTime / duration))
        : 0

  const displayTime =
    isDragging && previewRatio !== null ? previewRatio * duration : currentTime

  const tooltipRatio = isDragging ? previewRatio : hoverRatio

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = calcRatio(e.clientX)
    setIsDragging(true)
    setPreviewRatio(r)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return
    const r = calcRatio(e.clientX)
    if (isDragging) {
      setPreviewRatio(r)
    } else {
      setHoverRatio(r)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    const r = calcRatio(e.clientX)
    setIsDragging(false)
    setPreviewRatio(null)
    if (duration > 0) {
      onSeek(r * duration)
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      onSeek(Math.min(duration, currentTime + 5))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      onSeek(Math.max(0, currentTime - 5))
    }
  }

  return (
    <div className="flex items-center gap-3 select-none">
      <span className="text-[12px] font-mono-num text-[#5a5c53] min-w-[44px] shrink-0">
        {formatTime(displayTime)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(displayTime)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          setIsDragging(false)
          setPreviewRatio(null)
        }}
        onPointerLeave={() => setHoverRatio(null)}
        onKeyDown={handleKeyDown}
        className="relative flex-1 py-2 cursor-pointer group touch-none"
      >
        {/* Floating Exact Timestamp Pill on Hover / Drag */}
        {tooltipRatio !== null && duration > 0 && (
          <div
            className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-[6px] bg-[#22261f] text-[#efe9e0] text-[11px] font-mono-num shadow-sm whitespace-nowrap"
            style={{ left: `${tooltipRatio * 100}%` }}
          >
            {formatTime(tooltipRatio * duration)}
          </div>
        )}

        {/* Track */}
        <div className="relative h-2 rounded-full bg-[#22261f]/14 group-hover:h-2.5 transition-all">
          <div
            className="h-full rounded-full bg-[#2e5b44]"
            style={{ width: `${activeRatio * 100}%` }}
          />
          {/* Spotify-style Scrubber Thumb */}
          {duration > 0 && (
            <div
              className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#2e5b44] ring-2 ring-white shadow transition-transform ${
                isDragging
                  ? 'w-4 h-4 scale-110 opacity-100'
                  : 'w-3.5 h-3.5 opacity-0 group-hover:opacity-100'
              }`}
              style={{ left: `${activeRatio * 100}%` }}
            />
          )}
        </div>
      </div>

      <span className="text-[12px] font-mono-num text-[#5a5c53] min-w-[44px] text-right shrink-0">
        {formatTime(duration)}
      </span>
    </div>
  )
}
