import { useEffect, useRef } from 'react'

interface AudioWaveformProps {
  audioElement: HTMLAudioElement | null
  isPlaying: boolean
  progress: number
}

const BAR_COUNT = 36

export function AudioWaveform({ audioElement, isPlaying, progress }: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const sourceMapRef = useRef<WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>>(
    new WeakMap(),
  )
  const audioCtxRef = useRef<AudioContext | null>(null)

  useEffect(() => {
    if (!audioElement) return

    const ensureAnalyser = () => {
      if (!audioCtxRef.current) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        audioCtxRef.current = new Ctx()
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') {
        void ctx.resume()
      }
      if (!sourceMapRef.current.has(audioElement)) {
        try {
          const src = ctx.createMediaElementSource(audioElement)
          const analyser = ctx.createAnalyser()
          analyser.fftSize = 128
          analyser.smoothingTimeConstant = 0.78
          src.connect(analyser)
          analyser.connect(ctx.destination)
          sourceMapRef.current.set(audioElement, src)
          analyserRef.current = analyser
        } catch {
          // Fallback if audio element already connected
        }
      }
    }

    if (isPlaying) {
      ensureAnalyser()
    }
  }, [audioElement, isPlaying])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return

    let rafId = 0
    const freqData = new Uint8Array(64)

    const draw = () => {
      const width = canvas.width
      const height = canvas.height
      ctx2d.clearRect(0, 0, width, height)

      if (isPlaying && analyserRef.current) {
        analyserRef.current.getByteFrequencyData(freqData)
      }

      const gap = 3
      const barWidth = (width - gap * (BAR_COUNT - 1)) / BAR_COUNT
      const progressIdx = Math.floor((progress / 100) * BAR_COUNT)

      for (let i = 0; i < BAR_COUNT; i++) {
        let amplitude = 0.16 + Math.sin(i * 0.55) * 0.08
        if (isPlaying && analyserRef.current) {
          const bin = Math.min(freqData.length - 1, Math.floor((i / BAR_COUNT) * 32))
          amplitude = Math.max(0.14, freqData[bin] / 255)
        }
        const barHeight = Math.max(4, amplitude * (height - 4))
        const x = i * (barWidth + gap)
        const y = (height - barHeight) / 2

        ctx2d.fillStyle =
          i <= progressIdx || isPlaying ? '#d94826' : 'rgba(34, 38, 31, 0.18)'
        ctx2d.beginPath()
        ctx2d.roundRect(x, y, barWidth, barHeight, 99)
        ctx2d.fill()
      }

      if (isPlaying) {
        rafId = window.requestAnimationFrame(draw)
      }
    }

    draw()
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [isPlaying, progress])

  return (
    <canvas
      ref={canvasRef}
      width={260}
      height={38}
      aria-label="Live audio frequency waveform"
      className="w-[220px] sm:w-[260px] h-[38px] shrink-0"
    />
  )
}
