import { useState } from 'react'
import { CheckCircle2, Loader2, Volume2, XCircle } from 'lucide-react'
import { MathText } from './MathText'
import { apiUrl } from '../lib/api'

const PRESET_FORMULAS = [
  {
    label: "Euler's Identity",
    latex: String.raw`We found that $e^{ix} = \cos(x) + i\sin(x)$ is important.`,
    mathOnly: String.raw`e^{ix} = \cos(x) + i\sin(x)`,
  },
  {
    label: 'Quadratic Formula',
    latex: String.raw`The roots are $x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$.`,
    mathOnly: String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
  },
  {
    label: 'Gaussian Integral',
    latex: String.raw`Evaluate $\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}$.`,
    mathOnly: String.raw`\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}`,
  },
  {
    label: 'Mean Squared Error',
    latex: String.raw`Loss $L = \frac{1}{n} \sum_{i=1}^{n} (y_i - \hat{y}_i)^2$.`,
    mathOnly: String.raw`L = \frac{1}{n} \sum_{i=1}^{n} (y_i - \hat{y}_i)^2`,
  },
]

export function LatexPlayground() {
  const [input, setInput] = useState(PRESET_FORMULAS[0].latex)
  const [naiveBroken, setNaiveBroken] = useState(
    'We found that eix = cos(x) + isin(x) is important.',
  )
  const [spoken, setSpoken] = useState(
    'We found that e to the power of i x equals cosine of x plus i sine of x is important.',
  )
  const [loading, setLoading] = useState(false)
  const [speaking, setSpeaking] = useState(false)

  const handleTranslate = async (text: string) => {
    setInput(text)
    if (!text.trim()) {
      setSpoken('')
      setNaiveBroken('')
      return
    }
    setLoading(true)
    try {
      const res = await fetch(apiUrl('/api/translate-latex'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (res.ok) {
        const data = await res.json()
        setSpoken(data.spoken)
        setNaiveBroken(data.naive_broken ?? '')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleSpeak = async () => {
    if (!spoken.trim()) return
    setSpeaking(true)
    try {
      const res = await fetch(apiUrl('/api/tts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: spoken, voice: 'en-US-AriaNeural', rate: '+0%' }),
      })
      if (res.ok) {
        const data = await res.json()
        const audio = new Audio(apiUrl(data.audio_url))
        await audio.play()
      }
    } finally {
      setSpeaking(false)
    }
  }

  // Extract first $...$ block for live KaTeX preview
  const mathMatch = input.match(/\$([^$]+)\$/)
  const previewLatex = mathMatch ? mathMatch[1] : input

  return (
    <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[16px] p-6 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-[#5a5c53] mr-1">
            Paper &amp; benchmark presets:
          </span>
          {PRESET_FORMULAS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => void handleTranslate(preset.latex)}
              className="h-8 px-3.5 rounded-full border border-[#22261f]/15 bg-[#efe9e0] text-[13px] font-medium text-[#22261f] hover:border-[#2e5b44] hover:text-[#2e5b44] transition-colors cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Live KaTeX Preview */}
        <div className="px-4 py-2 rounded-[10px] bg-white border border-[#22261f]/10 text-[15px] sm:text-[16px] text-[#22261f] overflow-x-auto max-w-full">
          <MathText latex={previewLatex} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="space-y-2">
          <label
            htmlFor="latex-input"
            className="block text-[13px] font-medium text-[#5a5c53]"
          >
            1. Raw LaTeX Input
          </label>
          <textarea
            id="latex-input"
            rows={4}
            value={input}
            onChange={(e) => void handleTranslate(e.target.value)}
            className="w-full p-4 rounded-[10px] border border-[#22261f]/15 bg-[#efe9e0]/65 font-mono-num text-[14px] text-[#22261f] focus:outline-2 focus:outline-[#2e5b44]"
            placeholder="Paste LaTeX like $e^{ix} = \cos(x) + i\sin(x)$..."
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#991b1b]">
            <XCircle className="w-3.5 h-3.5" />
            <span>2. Traditional Reader (Broken)</span>
          </div>
          <div className="min-h-[114px] p-4 rounded-[10px] border border-[#dc2626]/20 bg-[#fef2f2]/70 font-mono-num text-[14px] leading-relaxed text-[#7f1d1d]">
            {naiveBroken || 'Broken output simulation...'}
          </div>
        </div>

        <div className="space-y-2 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#2e5b44]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>3. BoloPaper Spoken English</span>
              </span>
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2e5b44]" />}
            </div>
            <div className="min-h-[114px] p-4 rounded-[10px] border border-[#2e5b44]/30 bg-[#eef3ef] text-[15px] leading-relaxed text-[#22261f]">
              {spoken || 'Translation will appear here...'}
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void handleSpeak()}
          disabled={speaking || !spoken.trim()}
          className="h-11 px-6 rounded-full bg-[#22261f] text-[#efe9e0] text-[14px] font-medium inline-flex items-center gap-2 hover:bg-[#2e5b44] transition-colors disabled:opacity-50 cursor-pointer"
        >
          {speaking ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Volume2 className="w-4 h-4" />
          )}
          <span>{speaking ? 'Synthesizing...' : 'Listen Normalized Equation'}</span>
        </button>
      </div>
    </div>
  )
}
