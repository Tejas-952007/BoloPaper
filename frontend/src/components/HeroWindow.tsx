import { useEffect, useState } from 'react'
import { CheckCircle2, Volume2, XCircle } from 'lucide-react'
import { MathText } from './MathText'

const DEMO_CASES = [
  {
    id: 'euler',
    title: "Euler's Identity",
    tag: 'Complex Analysis',
    latex: String.raw`e^{ix} = \cos(x) + i\sin(x)`,
    broken: 'eix cos(x) i sin(x)',
    spoken: 'e to the power of i x equals cosine of x plus i sine of x',
  },
  {
    id: 'quad',
    title: 'Quadratic Formula',
    tag: 'Algebra · Normalized',
    latex: String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
    broken: 'x b pm sqrt b2 4ac 2a',
    spoken: 'x equals minus b plus or minus the square root of b squared minus 4ac over 2a',
  },
  {
    id: 'mse',
    title: 'Mean Squared Error',
    tag: 'ML Loss · Normalized',
    latex: String.raw`L = \frac{1}{n} \sum_{i=1}^{n} (y_i - \hat{y}_i)^2`,
    broken: 'L 1 n sum i 1 n yi y i 2',
    spoken: 'L equals 1 over n the sum from i equals 1 to n of y sub i minus y hat sub i squared',
  },
]

export function HeroWindow() {
  const [activeIdx, setActiveIdx] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % DEMO_CASES.length)
    }, 3600)
    return () => window.clearInterval(timer)
  }, [])

  const current = DEMO_CASES[activeIdx]

  return (
    <div className="hero-lit-frame hero-frame-fade rounded-t-[20px] pt-7 px-4 md:px-8 overflow-hidden border border-b-0 border-[#141413]/12">
      <div className="max-w-[920px] mx-auto rounded-t-[14px] bg-[#1c1f1a] text-[#f5f3ee] border border-b-0 border-white/10 shadow-[0_24px_60px_-20px_rgba(34,38,31,0.45)] overflow-hidden">
        {/* Window Chrome */}
        <div className="h-10 px-4 border-b border-white/8 flex items-center justify-between text-[12px] text-[#a19e96]">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/15" />
            <span className="ml-2 font-mono-num text-[#f5f3ee]/85">
              sigmafm — private-audio-lab
            </span>
          </div>
          <span className="hidden sm:inline font-mono-num text-[#86efac]">
            LaTeX + Neural TTS
          </span>
        </div>

        {/* Window Body */}
        <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] min-h-[270px]">
          {/* Left Equation Queue */}
          <div className="hidden md:flex flex-col gap-1.5 p-3 border-r border-white/8 bg-white/[0.02]">
            <p className="px-2.5 py-1 text-[11px] font-mono-num uppercase tracking-wider text-[#a19e96]">
              Paper &amp; Textbook Equations
            </p>
            {DEMO_CASES.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`text-left px-3 py-2.5 rounded-[8px] transition-colors cursor-pointer ${
                  idx === activeIdx
                    ? 'bg-white/10 text-[#f5f3ee]'
                    : 'text-[#a19e96] hover:bg-white/5'
                }`}
              >
                <span className="block text-[13px] font-medium">{item.title}</span>
                <span className="block text-[11px] font-mono-num opacity-70 mt-0.5">
                  {item.tag}
                </span>
              </button>
            ))}
          </div>

          {/* Right Live Normalization Preview */}
          <div className="p-5 md:p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="px-3.5 py-2 rounded-[8px] bg-white/[0.06] border border-white/10 text-[15px] sm:text-[17px] text-white overflow-x-auto max-w-full">
                <MathText latex={current.latex} />
              </div>
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[12px] font-mono-num text-[#a19e96]">
                <Volume2 className="w-3.5 h-3.5 text-[#86efac]" />
                AriaNeural
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-[8px] bg-[#ef4444]/10 border border-[#ef4444]/20">
                <div className="flex items-center gap-1.5 text-[11px] font-mono-num text-[#fca5a5] mb-1">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>STANDARD PDF READER</span>
                </div>
                <p className="text-[13px] font-mono-num text-[#f5f3ee]/75 line-through decoration-[#fca5a5]/50">
                  &ldquo;{current.broken}&rdquo;
                </p>
              </div>

              <div className="p-3 rounded-[8px] bg-[#d94826]/35 border border-[#86efac]/25">
                <div className="flex items-center gap-1.5 text-[11px] font-mono-num text-[#86efac] mb-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>BOLOPAPER OUTPUT</span>
                </div>
                <p className="text-[13px] leading-relaxed text-[#f5f3ee]">
                  &ldquo;{current.spoken}&rdquo;
                </p>
              </div>
            </div>

            {/* Subtle Waveform Strip */}
            <div className="pt-1 flex items-center gap-1.5" aria-hidden="true">
              {[18, 32, 24, 42, 28, 48, 22, 36, 44, 26, 38, 20, 34, 46, 28, 18].map(
                (h, i) => (
                  <span
                    key={i}
                    className="flex-1 rounded-full bg-[#86efac]/55 transition-all duration-500"
                    style={{ height: `${Math.max(6, ((h + activeIdx * 7) % 24) + 6)}px` }}
                  />
                ),
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
