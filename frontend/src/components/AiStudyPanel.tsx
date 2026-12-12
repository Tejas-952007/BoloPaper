import { useEffect, useRef, useState } from 'react'
import {
  BookMarked,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Layers,
  Lightbulb,
  Link2,
  Loader2,
  Lock,
  MessageSquareText,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react'
import { apiFetch, apiUrl, formatNetworkError } from '../lib/api'
import type {
  AudiobookChapter,
  PodcastResponse,
  RagAnswer,
  StudyPack,
  UnderstandResponse,
} from '../types'
import { MathText } from './MathText'

interface AiStudyPanelProps {
  jobId: string
  title: string
  startPage: number
  endPage: number
  totalPages?: number
  chapters?: AudiobookChapter[]
  category?: string
  visibility?: 'private' | 'public' | 'unlisted'
  isOwner?: boolean
  onVisibilityChange?: (next: 'private' | 'public' | 'unlisted', nextCategory?: string) => void
  onPauseAudiobook?: () => boolean
  onResumeAudiobook?: () => void
}

type StudioTab = 'ask' | 'understand' | 'pack' | 'flashcards' | 'podcast'

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  rag?: RagAnswer
}

const STARTER_PROMPTS = [
  'Summarize key concepts for my exam',
  'What are the most important formulas?',
  'Explain the main idea in simple words',
  'Give me likely exam questions',
]

export function AiStudyPanel({
  jobId,
  title,
  startPage,
  endPage,
  totalPages,
  chapters = [],
  category = 'General',
  visibility = 'private',
  isOwner = true,
  onVisibilityChange,
  onPauseAudiobook,
  onResumeAudiobook,
}: AiStudyPanelProps) {
  const [tab, setTab] = useState<StudioTab>('ask')
  const [selectedScope, setSelectedScope] = useState<'full' | number>('full')
  const [currentVis, setCurrentVis] = useState<'private' | 'public' | 'unlisted'>(visibility)
  const [publishCategory, setPublishCategory] = useState(category || 'General')
  const [visSaving, setVisSaving] = useState(false)
  const [pendingPublic, setPendingPublic] = useState(false)
  const [rightsChecked, setRightsChecked] = useState(false)

  const resolvedTotalPages =
    totalPages || (chapters.length > 0 ? Math.max(...chapters.map((c) => c.end_page)) : endPage)
  const activeScopeChapter =
    typeof selectedScope === 'number' && chapters[selectedScope]
      ? chapters[selectedScope]
      : null
  const scopeStart = activeScopeChapter ? activeScopeChapter.start_page : 1
  const scopeEnd = activeScopeChapter ? activeScopeChapter.end_page : Math.max(startPage, resolvedTotalPages)
  const scopeLabel = activeScopeChapter
    ? `${activeScopeChapter.title} (p.${scopeStart}–${scopeEnd})`
    : `Full Book / Syllabus (p.1–${scopeEnd})`

  // ChatGPT-style RAG Q&A state
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [askError, setAskError] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(false)
  const [liveMode, setLiveMode] = useState(false)
  const [wakeEnabled, setWakeEnabled] = useState(false)
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'listening' | 'thinking' | 'speaking' | 'wake'>('idle')
  const recognitionRef = useRef<any>(null)
  const wakeRecRef = useRef<any>(null)
  const activeAudioRef = useRef<HTMLAudioElement | null>(null)
  const liveModeRef = useRef(false)
  const wakeEnabledRef = useRef(false)
  const manualStopRef = useRef(false)
  const resumeBookAfterAnswerRef = useRef(false)
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    liveModeRef.current = liveMode
  }, [liveMode])

  useEffect(() => {
    wakeEnabledRef.current = wakeEnabled
  }, [wakeEnabled])

  const stopWakeListener = () => {
    if (wakeRecRef.current) {
      try {
        wakeRecRef.current.onresult = null
        wakeRecRef.current.onend = null
        wakeRecRef.current.onerror = null
        wakeRecRef.current.abort()
      } catch {
        // ignore abort errors
      }
      wakeRecRef.current = null
    }
  }

  const startWakeListener = () => {
    if (!wakeEnabledRef.current || manualStopRef.current || liveModeRef.current) return
    const w = window as any
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!SpeechRec) return
    stopWakeListener()
    const rec = new SpeechRec()
    rec.lang = 'en-IN'
    rec.continuous = true
    rec.interimResults = true
    rec.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = String(event.results[i][0]?.transcript || '').toLowerCase()
        if (/(?:hey\s+sigma|ok\s+sigma|hello\s+sigma|\bsigma\b|\bjarvis\b)/.test(chunk)) {
          stopWakeListener()
          manualStopRef.current = false
          setAutoSpeak(true)
          liveModeRef.current = true
          setLiveMode(true)
          startListening(true)
          return
        }
        if (/\b(?:stop|thamb|tham|band kar)\b/.test(chunk)) {
          hardStopVoice()
          return
        }
      }
    }
    rec.onerror = () => {
      wakeRecRef.current = null
    }
    rec.onend = () => {
      wakeRecRef.current = null
      if (wakeEnabledRef.current && !manualStopRef.current && !liveModeRef.current && !speaking) {
        setTimeout(() => startWakeListener(), 350)
      }
    }
    wakeRecRef.current = rec
    setVoiceStatus('wake')
    try {
      rec.start()
    } catch {
      wakeRecRef.current = null
    }
  }

  const toggleWakeMode = () => {
    if (wakeEnabled) {
      wakeEnabledRef.current = false
      setWakeEnabled(false)
      stopWakeListener()
      if (!listening && !speaking) setVoiceStatus('idle')
      return
    }
    const w = window as any
    if (!(w.SpeechRecognition || w.webkitSpeechRecognition)) {
      setAskError('Wake word is not supported in this browser. Please use Chrome or Edge.')
      return
    }
    manualStopRef.current = false
    wakeEnabledRef.current = true
    setWakeEnabled(true)
    setAutoSpeak(true)
    setAskError(null)
    startWakeListener()
  }

  // Global shortcut: Alt+S toggles Jarvis listening without touching the Live button
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        setTab('ask')
        if (listening || speaking || liveModeRef.current) {
          hardStopVoice()
        } else {
          manualStopRef.current = false
          liveModeRef.current = true
          setLiveMode(true)
          setAutoSpeak(true)
          startListening(true)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [listening, speaking])

  const hardStopVoice = () => {
    manualStopRef.current = true
    liveModeRef.current = false
    wakeEnabledRef.current = false
    resumeBookAfterAnswerRef.current = false
    stopWakeListener()
    setWakeEnabled(false)
    setLiveMode(false)
    setListening(false)
    setSpeaking(false)
    setVoiceStatus('idle')
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null
        recognitionRef.current.onend = null
        recognitionRef.current.onerror = null
        recognitionRef.current.abort()
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null
    }
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null
        activeAudioRef.current.onerror = null
        activeAudioRef.current.pause()
        activeAudioRef.current.currentTime = 0
      } catch {
        // ignore pause errors
      }
      activeAudioRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore synth errors
      }
    }
  }

  useEffect(() => {
    return () => {
      hardStopVoice()
    }
  }, [])

  // Understand This state
  const [snippetInput, setSnippetInput] = useState('')
  const [explaining, setExplaining] = useState(false)
  const [explainError, setExplainError] = useState<string | null>(null)
  const [understood, setUnderstood] = useState<UnderstandResponse | null>(null)

  // Study Pack & Flashcards state
  const [pack, setPack] = useState<StudyPack | null>(null)
  const [packLoading, setPackLoading] = useState(false)
  const [packError, setPackError] = useState<string | null>(null)
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({})
  const [cardIndex, setCardIndex] = useState(0)
  const [cardFlipped, setCardFlipped] = useState(false)

  // Podcast state
  const [podcast, setPodcast] = useState<PodcastResponse | null>(null)
  const [podcastLoading, setPodcastLoading] = useState(false)
  const [podcastError, setPodcastError] = useState<string | null>(null)

  useEffect(() => {
    setCurrentVis(visibility)
    setPublishCategory(category || 'General')
  }, [visibility, category, jobId])

  useEffect(() => {
    hardStopVoice()
    setSelectedScope('full')
    setMessages([])
    setPack(null)
    setPodcast(null)
    setUnderstood(null)
    setAskError(null)
    setPackError(null)
    setPodcastError(null)
    setExplainError(null)
    setSelectedAnswers({})
    setCardIndex(0)
    setCardFlipped(false)
  }, [jobId])

  useEffect(() => {
    // When switching between Full Book and a specific chapter, refresh generated study pack
    setPack(null)
    setPodcast(null)
    setSelectedAnswers({})
    setCardIndex(0)
    setCardFlipped(false)
  }, [selectedScope])

  useEffect(() => {
    if (messages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [messages, asking])

  const changeVisibility = async (
    next: 'private' | 'public' | 'unlisted',
    confirmedRights = false,
  ) => {
    if (!isOwner || next === currentVis || visSaving) return
    if (next === 'public' && !confirmedRights) {
      setRightsChecked(false)
      setPendingPublic(true)
      return
    }
    setVisSaving(true)
    try {
      const res = await apiFetch(`/api/jobs/${jobId}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visibility: next,
          confirmed_rights: confirmedRights,
          category: next === 'public' ? publishCategory : undefined,
        }),
      })
      if (res.ok) {
        setCurrentVis(next)
        setPendingPublic(false)
        setRightsChecked(false)
        onVisibilityChange?.(next, next === 'public' ? publishCategory : undefined)
      }
    } finally {
      setVisSaving(false)
    }
  }

  const changeCategory = async (nextCategory: string) => {
    if (!isOwner || visSaving) return
    setPublishCategory(nextCategory)
    setVisSaving(true)
    try {
      const res = await apiFetch(`/api/jobs/${jobId}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visibility: currentVis,
          confirmed_rights: currentVis === 'public',
          category: nextCategory,
        }),
      })
      if (res.ok) {
        onVisibilityChange?.(currentVis, nextCategory)
      }
    } finally {
      setVisSaving(false)
    }
  }

  const sendQuestion = async (rawPrompt: string) => {
    const clean = rawPrompt.trim()
    if (clean.length < 2 || asking) return

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: clean,
    }
    const historyPayload = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 320),
    }))

    setMessages((prev) => [...prev, userMsg])
    setQuestion('')
    setAsking(true)
    setAskError(null)

    try {
      const res = await apiFetch(`/api/jobs/${jobId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: clean,
          history: historyPayload,
          start_page: scopeStart,
          end_page: scopeEnd,
          chapter_title: scopeLabel,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Could not query this document')
      }
      const rag = (await res.json()) as RagAnswer
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: rag.answer,
          rag,
        },
      ])
      if ((autoSpeak || liveModeRef.current) && rag.answer) {
        void speakExplanation(rag.answer.slice(0, 900), liveModeRef.current)
      } else if (liveModeRef.current) {
        startListening(true)
      } else {
        setVoiceStatus('idle')
      }
    } catch (err) {
      setAskError(formatNetworkError(err, 'RAG search failed'))
      setVoiceStatus('idle')
    } finally {
      setAsking(false)
    }
  }

  const isStopCommand = (text: string): boolean => {
    const cleaned = text.trim().toLowerCase().replace(/[.!?,]+$/g, '')
    return [
      'stop',
      'thamb',
      'tham',
      'pause',
      'bas',
      'quiet',
      'shut up',
      'stop listening',
      'band kar',
    ].includes(cleaned)
  }

  const isResumeCommand = (text: string): boolean => {
    const cleaned = text.trim().toLowerCase().replace(/[.!?,]+$/g, '')
    return [
      'resume',
      'continue',
      'play',
      'chalu kar',
      'pudhe',
      'resume book',
      'continue playing',
    ].includes(cleaned)
  }

  const startListening = (isLiveTurn: boolean) => {
    if (manualStopRef.current && !isLiveTurn) return
    const w = window as any
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!SpeechRec) {
      setAskError('Voice input is not supported in this browser. Please use Chrome or Edge.')
      setLiveMode(false)
      liveModeRef.current = false
      setVoiceStatus('idle')
      return
    }
    if (onPauseAudiobook && onPauseAudiobook()) {
      resumeBookAfterAnswerRef.current = true
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null
        recognitionRef.current.onend = null
        recognitionRef.current.onerror = null
        recognitionRef.current.abort()
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null
    }
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.pause()
      } catch {
        // ignore
      }
      activeAudioRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setAskError(null)
    setSpeaking(false)
    manualStopRef.current = false

    const rec = new SpeechRec()
    rec.lang = 'en-IN'
    rec.interimResults = true
    rec.maxAlternatives = 1
    let finalTranscript = ''
    rec.onresult = (event: any) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const txt = event.results[i][0]?.transcript || ''
        if (event.results[i].isFinal) {
          finalTranscript += txt + ' '
        } else {
          interim += txt
        }
      }
      const combined = (finalTranscript + interim).trim()
      setQuestion(combined)
      if (isStopCommand(combined)) {
        hardStopVoice()
      }
    }
    rec.onerror = () => {
      setListening(false)
      setVoiceStatus('idle')
      if (!liveModeRef.current) return
      liveModeRef.current = false
      setLiveMode(false)
    }
    rec.onend = () => {
      recognitionRef.current = null
      setListening(false)
      if (manualStopRef.current) {
        setVoiceStatus('idle')
        return
      }
      const spoken = finalTranscript.trim()
      if (!spoken) {
        // Never silently loop on silence — stop cleanly so it never starts unexpectedly
        liveModeRef.current = false
        setLiveMode(false)
        setVoiceStatus('idle')
        return
      }
      if (isStopCommand(spoken)) {
        hardStopVoice()
        return
      }
      if (isResumeCommand(spoken)) {
        hardStopVoice()
        onResumeAudiobook?.()
        return
      }
      setVoiceStatus('thinking')
      setAutoSpeak(true)
      void sendQuestion(spoken)
    }
    recognitionRef.current = rec
    setListening(true)
    setVoiceStatus('listening')
    try {
      rec.start()
    } catch {
      setListening(false)
      setVoiceStatus('idle')
    }
  }

  const toggleVoiceInput = () => {
    if (listening || speaking || liveMode) {
      hardStopVoice()
      return
    }
    liveModeRef.current = false
    setLiveMode(false)
    startListening(false)
  }

  const toggleLiveMode = () => {
    if (liveMode || listening || speaking) {
      hardStopVoice()
      return
    }
    liveModeRef.current = true
    setLiveMode(true)
    setAutoSpeak(true)
    startListening(true)
  }

  const handleUnderstand = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = snippetInput.trim()
    if (clean.length < 2) return
    setExplaining(true)
    setExplainError(null)
    try {
      const res = await apiFetch('/api/understand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Could not explain this snippet')
      }
      setUnderstood((await res.json()) as UnderstandResponse)
    } catch (err) {
      setExplainError(formatNetworkError(err, 'Understand request failed'))
    } finally {
      setExplaining(false)
    }
  }

  const finishSpeaking = (resumeLive: boolean) => {
    activeAudioRef.current = null
    setSpeaking(false)
    if (resumeLive && liveModeRef.current && !manualStopRef.current) {
      startListening(true)
    } else {
      setVoiceStatus('idle')
      if (resumeBookAfterAnswerRef.current && !manualStopRef.current) {
        resumeBookAfterAnswerRef.current = false
        onResumeAudiobook?.()
      }
      if (wakeEnabledRef.current && !manualStopRef.current) {
        startWakeListener()
      }
    }
  }

  const speakExplanation = async (text: string, resumeLive = false) => {
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.pause()
      } catch {
        // ignore
      }
      activeAudioRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    manualStopRef.current = false
    setSpeaking(true)
    setVoiceStatus('speaking')
    try {
      const res = await apiFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice: 'en-US-AriaNeural', rate: '+0%' }),
      })
      if (manualStopRef.current) {
        finishSpeaking(false)
        return
      }
      if (res.ok) {
        const data = (await res.json()) as { audio_url: string }
        const audio = new Audio(apiUrl(data.audio_url))
        activeAudioRef.current = audio
        audio.onended = () => finishSpeaking(resumeLive)
        audio.onerror = () => finishSpeaking(false)
        await audio.play()
        return
      }
    } catch {
      // Fallback to browser SpeechSynthesis for offline / instant accessibility
    }
    if (manualStopRef.current) {
      finishSpeaking(false)
      return
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(text)
      utter.rate = 1.0
      utter.onend = () => finishSpeaking(resumeLive)
      utter.onerror = () => finishSpeaking(false)
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utter)
      return
    }
    finishSpeaking(false)
  }

  const loadStudyPack = async () => {
    setPackLoading(true)
    setPackError(null)
    try {
      const res = await apiFetch(
        `/api/jobs/${jobId}/study-pack?start_page=${scopeStart}&end_page=${scopeEnd}`,
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Could not generate study pack')
      }
      setPack((await res.json()) as StudyPack)
      setSelectedAnswers({})
      setCardIndex(0)
      setCardFlipped(false)
    } catch (err) {
      setPackError(formatNetworkError(err, 'Study pack generation failed'))
    } finally {
      setPackLoading(false)
    }
  }

  const generatePodcast = async () => {
    setPodcastLoading(true)
    setPodcastError(null)
    try {
      const res = await apiFetch(`/api/jobs/${jobId}/podcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start_page: scopeStart, end_page: scopeEnd }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Could not generate podcast')
      }
      setPodcast((await res.json()) as PodcastResponse)
    } catch (err) {
      setPodcastError(formatNetworkError(err, 'Podcast synthesis failed'))
    } finally {
      setPodcastLoading(false)
    }
  }

  const switchTab = (next: StudioTab) => {
    if (next !== 'ask') {
      hardStopVoice()
    }
    setTab(next)
    if ((next === 'pack' || next === 'flashcards') && !pack && !packLoading) {
      void loadStudyPack()
    }
  }

  const flashcards = pack?.flashcards || []
  const activeCard = flashcards[cardIndex] || null

  return (
    <section className="mt-6 bg-[#f7f5f0] border border-[#141413]/12 rounded-[16px] overflow-hidden">
      <header className="px-5 py-3.5 border-b border-[#141413]/10 bg-[#eae6dc]/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#d94826]" />
          <h4 className="font-display text-[15px] font-semibold text-[#141413]">
            AI Study Studio
          </h4>
          {isOwner ? (
            <select
              aria-label="Classify your PDF document"
              title="Classify your PDF (saved automatically)"
              value={publishCategory}
              disabled={visSaving}
              onChange={(e) => void changeCategory(e.target.value)}
              className="h-6 px-2.5 rounded-full bg-[#141413] text-[#f5f3ee] text-[10.5px] font-mono-num uppercase tracking-wider cursor-pointer focus:outline-none"
            >
              <option>Mathematics</option>
              <option>Research Paper</option>
              <option>Textbook</option>
              <option>Business</option>
              <option>Legal</option>
              <option>Fiction</option>
              <option>General</option>
            </select>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-[#141413] text-[#f5f3ee] text-[10px] font-mono-num uppercase tracking-wider">
              {category}
            </span>
          )}
          {isOwner && (
            <div
              className="inline-flex rounded-full bg-white border border-[#141413]/12 p-0.5"
              title="Control who can view this document"
            >
              {([
                { id: 'private', label: 'Private', icon: Lock },
                { id: 'unlisted', label: 'Unlisted', icon: Link2 },
                { id: 'public', label: 'Public', icon: Globe },
              ] as const).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  disabled={visSaving}
                  onClick={() => void changeVisibility(id)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    currentVis === id
                      ? id === 'public'
                        ? 'bg-[#15803d] text-white'
                        : id === 'unlisted'
                          ? 'bg-[#d94826] text-white'
                          : 'bg-[#141413] text-white'
                      : 'text-[#5a5952] hover:text-[#141413]'
                  }`}
                >
                  <Icon className="w-2.5 h-2.5" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap rounded-full bg-[#141413]/6 p-0.5 border border-[#141413]/10">
          {([
            { id: 'ask', label: 'Ask Paper', icon: MessageSquareText },
            { id: 'understand', label: 'Understand', icon: Lightbulb },
            { id: 'pack', label: 'Study Pack', icon: BookMarked },
            { id: 'flashcards', label: 'Flashcards', icon: Layers },
            { id: 'podcast', label: 'Podcast', icon: Mic },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`px-3 py-1 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === id
                  ? id === 'podcast'
                    ? 'bg-[#d94826] text-white'
                    : 'bg-[#141413] text-[#f5f3ee]'
                  : 'text-[#5a5952] hover:text-[#141413]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="p-5">
        {/* Mandatory Copyright Confirmation Before Publishing Publicly */}
        {pendingPublic && (
          <div className="mb-4 rounded-[12px] border border-[#d94826]/35 bg-[#fff7f5] p-4 space-y-3">
            <p className="text-[13.5px] font-semibold text-[#141413]">
              Confirm classification &amp; sharing rights before publishing
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <label htmlFor="publish-category" className="font-medium text-[#141413]">
                Document Type:
              </label>
              <select
                id="publish-category"
                value={publishCategory}
                onChange={(e) => setPublishCategory(e.target.value)}
                className="h-9 px-3 rounded-full bg-white border border-[#141413]/15 text-[12.5px] font-medium text-[#141413] cursor-pointer"
              >
                <option>Mathematics</option>
                <option>Research Paper</option>
                <option>Textbook</option>
                <option>Business</option>
                <option>Legal</option>
                <option>Fiction</option>
                <option>General</option>
              </select>
              <span className="text-[11px] font-mono-num text-[#5a5952]">
                (auto-detected: {category})
              </span>
            </div>
            <label className="flex items-start gap-2.5 text-[12.5px] leading-[1.5] text-[#5a5952] cursor-pointer">
              <input
                type="checkbox"
                checked={rightsChecked}
                onChange={(e) => setRightsChecked(e.target.checked)}
                className="mt-1 accent-[#d94826]"
              />
              <span>
                I confirm I own the rights or have permission to share this document publicly
                (no copyrighted textbooks, paid novels, or private personal data).
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!rightsChecked || visSaving}
                onClick={() => void changeVisibility('public', true)}
                className="h-9 px-4 rounded-full bg-[#15803d] text-white text-[12.5px] font-medium disabled:opacity-50 cursor-pointer"
              >
                {visSaving ? 'Publishing...' : 'Publish to Public Library'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingPublic(false)
                  setRightsChecked(false)
                }}
                className="h-9 px-4 rounded-full border border-[#141413]/15 bg-white text-[12.5px] font-medium text-[#5a5952] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Chapter / Syllabus Scope Selector */}
        {chapters.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-[12px] bg-[#eae6dc]/45 border border-[#141413]/10 px-3.5 py-2.5">
            <span className="text-[11px] font-mono-num uppercase tracking-wider text-[#5a5952] font-semibold">
              Study Scope:
            </span>
            <select
              aria-label="Select chapter or full book"
              value={selectedScope === 'full' ? 'full' : String(selectedScope)}
              onChange={(e) => {
                const v = e.target.value
                setSelectedScope(v === 'full' ? 'full' : Number(v))
              }}
              className="flex-1 min-w-[200px] max-w-md h-9 px-3 rounded-full bg-white border border-[#141413]/15 text-[13px] font-medium text-[#141413] focus:outline-none focus:border-[#d94826] cursor-pointer"
            >
              <option value="full">
                Full Book / Syllabus Overview (p.1–{resolvedTotalPages})
              </option>
              {chapters.map((ch, idx) => (
                <option key={`${ch.title}-${idx}`} value={String(idx)}>
                  {ch.title} (p.{ch.start_page}–{ch.end_page})
                </option>
              ))}
            </select>
            <span className="text-[11.5px] font-mono-num text-[#d94826]">
              Active: p.{scopeStart}–{scopeEnd}
            </span>
          </div>
        )}

        {tab === 'ask' && (
          <div className="space-y-4">
            {messages.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-[#141413]/15 bg-white/70 p-4 space-y-3">
                <p className="text-[13.5px] text-[#5a5952]">
                  Chat with <span className="font-medium text-[#141413]">{activeScopeChapter ? activeScopeChapter.title : title}</span>{' '}
                  (pages {scopeStart}–{scopeEnd}) for exam-ready answers, worked examples, and citations.
                </p>
                <div className="flex flex-wrap gap-2">
                  {(activeScopeChapter
                    ? [
                        `Summarize ${activeScopeChapter.title} for my exam`,
                        `Explain the main concept with an example`,
                        `What are the most important formulas in this chapter?`,
                        `Give me exam-ready answers from this chapter`,
                      ]
                    : STARTER_PROMPTS
                  ).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendQuestion(prompt)}
                      className="px-3 py-1.5 rounded-full bg-[#eae6dc]/75 border border-[#141413]/10 text-[12.5px] font-medium text-[#141413] hover:bg-[#141413] hover:text-[#f5f3ee] transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3.5 max-h-[460px] overflow-y-auto pr-1">
                {messages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[16px] rounded-br-[4px] bg-[#141413] text-[#f5f3ee] px-4 py-2.5 text-[14px] leading-[1.5]">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="space-y-2.5">
                      <div className="bg-white border border-[#141413]/10 rounded-[16px] rounded-bl-[4px] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num uppercase tracking-wider">
                          <span className="text-[#d94826] font-semibold">
                            SigmaFM Tutor
                            {msg.rag?.intent ? ` · ${msg.rag.intent}` : ''}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void speakExplanation(msg.content.slice(0, 900))}
                              aria-label="Read answer aloud"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#eae6dc]/70 text-[#141413] hover:bg-[#141413] hover:text-[#f5f3ee] transition-colors cursor-pointer"
                            >
                              <Volume2 className="w-3 h-3" />
                              Listen
                            </button>
                            <span className="text-[#5a5952]">{msg.rag?.engine}</span>
                          </div>
                        </div>

                        {msg.rag?.sections && msg.rag.sections.length > 0 && msg.rag.engine === 'sigmafm-exam-tutor' ? (
                          <div className="space-y-3">
                            {msg.rag.sections.map((sec, sIdx) => (
                              <div key={sIdx} className="space-y-1">
                                <p className="text-[12px] font-semibold text-[#141413]">
                                  {sec.title}
                                </p>
                                <ul className="space-y-1">
                                  {sec.items.map((item, iIdx) => (
                                    <li
                                      key={iIdx}
                                      className="text-[13.5px] leading-[1.58] text-[#141413]/90 flex gap-2"
                                    >
                                      {sec.items.length > 1 && (
                                        <span className="text-[#d94826] shrink-0">•</span>
                                      )}
                                      <span>{item}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[14px] leading-[1.65] text-[#141413] whitespace-pre-line">
                            {msg.content}
                          </p>
                        )}

                        {msg.rag?.formulas && msg.rag.formulas.length > 0 && (
                          <div className="bg-[#141413] text-[#f5f3ee] rounded-[12px] p-3 space-y-2">
                            <p className="text-[10.5px] font-mono-num uppercase tracking-wider text-[#f26b49]">
                              Matching Equations
                            </p>
                            {msg.rag.formulas.map((f, i) => (
                              <div
                                key={`${f.page_number}-${i}`}
                                className="text-[13px] flex flex-col gap-0.5 border-t border-white/10 pt-2 first:border-t-0 first:pt-0"
                              >
                                <div className="text-white overflow-x-auto">
                                  <MathText latex={f.latex} />
                                </div>
                                <span className="text-[11.5px] text-[#a6a39a]">
                                  p.{f.page_number} · &ldquo;{f.spoken}&rdquo;
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {msg.rag?.citations && msg.rag.citations.length > 0 && (
                          <div className="grid gap-2 sm:grid-cols-2 pt-1">
                            {msg.rag.citations.map((c, idx) => (
                              <div
                                key={`${c.page_number}-${idx}`}
                                className="bg-[#eae6dc]/45 border border-[#141413]/10 rounded-[10px] p-2.5"
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#5a5952] mb-0.5">
                                  <span className="font-semibold text-[#141413]">
                                    Page {c.page_number}
                                  </span>
                                  <span>Score {c.score}</span>
                                </div>
                                <p className="text-[12px] leading-[1.45] text-[#5a5952] line-clamp-3">
                                  {c.snippet}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {msg.rag?.follow_ups && msg.rag.follow_ups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pl-1">
                          {msg.rag.follow_ups.map((fu) => (
                            <button
                              key={fu}
                              type="button"
                              onClick={() => void sendQuestion(fu)}
                              className="px-3 py-1 rounded-full border border-[#141413]/12 bg-white text-[12px] text-[#5a5952] hover:text-[#141413] hover:border-[#d94826] transition-colors cursor-pointer"
                            >
                              {fu} →
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ),
                )}

                {asking && (
                  <div className="inline-flex items-center gap-2 text-[13px] text-[#5a5952] bg-white border border-[#141413]/10 rounded-full px-4 py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#d94826]" />
                    Reading pages &amp; preparing exam answer...
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            )}

            {askError && (
              <p className="text-[13px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[10px] px-3.5 py-2">
                {askError}
              </p>
            )}

            {/* Google Live-Style Status Strip */}
            {(liveMode || listening || speaking || wakeEnabled || voiceStatus === 'thinking') && (
              <div
                aria-live="assertive"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#141413] text-[#f5f3ee] px-4 py-2.5"
              >
                <div className="flex items-center gap-2.5 text-[13px] font-medium">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      voiceStatus === 'listening'
                        ? 'bg-[#f26b49] animate-pulse'
                        : voiceStatus === 'speaking'
                          ? 'bg-[#22c55e] animate-pulse'
                          : voiceStatus === 'wake'
                            ? 'bg-[#38bdf8] animate-pulse'
                            : 'bg-[#f59e0b] animate-pulse'
                    }`}
                  />
                  <span>
                    {voiceStatus === 'listening'
                      ? 'SigmaFM Live · Audiobook paused · Say question, "stop", or "resume"'
                      : voiceStatus === 'speaking'
                        ? 'SigmaFM Live · Speaking answer...'
                        : voiceStatus === 'wake'
                          ? 'Hands-Free ON · Say "Hey Sigma" or "Jarvis" (or press Alt+S)'
                          : 'SigmaFM Live · Thinking...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={hardStopVoice}
                  className="h-8 px-4 rounded-full bg-[#d94826] text-white text-[12px] font-semibold hover:bg-[#b9381c] cursor-pointer"
                >
                  Stop
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void sendQuestion(question)
              }}
              className="flex flex-col sm:flex-row gap-2.5"
              aria-live="polite"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  listening
                    ? 'Listening... speak your question (say "stop" to cancel)'
                    : 'Type or tap Live / Speak to ask by voice...'
                }
                aria-label="Ask a question about this document"
                className="flex-1 h-11 px-4 rounded-full bg-white border border-[#141413]/15 text-[14px] text-[#141413] placeholder:text-[#5a5952]/70 focus:outline-none focus:border-[#d94826]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={toggleWakeMode}
                  aria-label={wakeEnabled ? 'Disable wake word' : 'Enable Hey Sigma wake word'}
                  aria-pressed={wakeEnabled}
                  title='Hands-free wake word: say "Hey Sigma" or "Jarvis"'
                  className={`h-11 px-3 rounded-full border text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    wakeEnabled
                      ? 'bg-[#0284c7] border-[#0284c7] text-white'
                      : 'bg-white border-[#141413]/15 text-[#5a5952] hover:text-[#141413] hover:border-[#d94826]'
                  }`}
                >
                  {wakeEnabled ? 'Wake ON' : 'Wake'}
                </button>
                <button
                  type="button"
                  onClick={toggleLiveMode}
                  aria-label={liveMode ? 'Stop live voice mode' : 'Start live hands-free voice mode'}
                  aria-pressed={liveMode}
                  className={`h-11 px-4 rounded-full border inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold transition-colors cursor-pointer ${
                    liveMode
                      ? 'bg-[#d94826] border-[#d94826] text-white'
                      : 'bg-[#141413] border-[#141413] text-[#f5f3ee] hover:bg-[#d94826] hover:border-[#d94826]'
                  }`}
                >
                  <Mic className="w-4 h-4" />
                  <span>{liveMode ? 'Stop Live' : 'Live'}</span>
                </button>
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  aria-label={listening ? 'Stop listening' : 'Ask one question by voice'}
                  aria-pressed={listening}
                  title={listening ? 'Stop listening' : 'Speak one question'}
                  className={`h-11 px-3 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                    listening && !liveMode
                      ? 'bg-[#d94826] border-[#d94826] text-white'
                      : 'bg-white border-[#141413]/15 text-[#141413] hover:border-[#d94826]'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#d94826]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setAutoSpeak((s) => !s)}
                  aria-label={autoSpeak ? 'Turn off auto-read answers' : 'Turn on auto-read answers'}
                  aria-pressed={autoSpeak}
                  title={autoSpeak ? 'Auto-read answers ON' : 'Auto-read answers OFF'}
                  className={`h-11 px-3.5 rounded-full border inline-flex items-center justify-center cursor-pointer ${
                    autoSpeak
                      ? 'bg-[#141413] border-[#141413] text-[#f5f3ee]'
                      : 'bg-white border-[#141413]/15 text-[#5a5952] hover:text-[#141413]'
                  }`}
                >
                  {autoSpeak ? <Volume2 className="w-4 h-4 text-[#f26b49]" /> : <VolumeX className="w-4 h-4" />}
                </button>
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([])
                      setAskError(null)
                    }}
                    title="Clear conversation"
                    className="h-11 px-3.5 rounded-full border border-[#141413]/15 text-[#5a5952] hover:text-[#141413] hover:bg-[#eae6dc]/60 inline-flex items-center justify-center cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={asking || question.trim().length < 2}
                  className="h-11 px-5 rounded-full bg-[#d94826] text-white text-[13px] font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {asking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Send
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'understand' && (
          <div className="space-y-4">
            <form onSubmit={handleUnderstand} className="space-y-3">
              <textarea
                rows={3}
                value={snippetInput}
                onChange={(e) => setSnippetInput(e.target.value)}
                placeholder="Paste any tough sentence, definition, or LaTeX equation (e.g. \frac{\sqrt{x^2+1}}{2} = y)..."
                className="w-full rounded-[14px] bg-white border border-[#141413]/15 p-3.5 text-[14px] text-[#141413] placeholder:text-[#5a5952]/70 focus:outline-none focus:border-[#d94826]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    String.raw`\int_0^1 x^2 \, dx = \frac{1}{3}`,
                    'In a right triangle, the square of the hypotenuse equals the sum of squares of the other two sides.',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setSnippetInput(sample)}
                      className="px-2.5 py-1 rounded-full bg-[#eae6dc]/75 text-[11.5px] text-[#5a5952] hover:text-[#141413] cursor-pointer"
                    >
                      Try sample
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={explaining || snippetInput.trim().length < 2}
                  className="h-10 px-5 rounded-full bg-[#d94826] text-white text-[13px] font-medium inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {explaining ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Lightbulb className="w-4 h-4" />
                  )}
                  Understand This
                </button>
              </div>
            </form>

            {explainError && (
              <p className="text-[13px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[10px] px-3.5 py-2">
                {explainError}
              </p>
            )}

            {understood && (
              <div className="bg-white border border-[#141413]/12 rounded-[14px] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-num uppercase tracking-wider text-[#d94826] font-semibold">
                    {understood.kind === 'math' ? 'Equation Explained' : 'Plain-English Breakdown'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void speakExplanation(understood.tts_text)}
                    disabled={speaking}
                    className="h-8 px-3.5 rounded-full bg-[#141413] text-[#f5f3ee] text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#f26b49]" />
                    {speaking ? 'Speaking...' : 'Speak Aloud'}
                  </button>
                </div>

                {understood.kind === 'math' && (
                  <div className="rounded-[10px] bg-[#141413] text-white p-3 overflow-x-auto">
                    <MathText latex={understood.input} />
                  </div>
                )}

                <p className="text-[14px] leading-[1.6] text-[#141413]">
                  {understood.explanation}
                </p>

                <div className="rounded-[10px] bg-[#eae6dc]/60 border border-[#141413]/10 p-3 text-[13px] text-[#141413]">
                  <strong className="font-semibold">Example / Revision Cue: </strong>
                  {understood.example}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'flashcards' && (
          <div className="space-y-4">
            {packLoading && !pack ? (
              <div className="py-10 flex items-center justify-center gap-2 text-[13px] text-[#5a5952]">
                <Loader2 className="w-4 h-4 animate-spin text-[#d94826]" />
                Building revision flashcards...
              </div>
            ) : flashcards.length === 0 ? (
              <p className="text-[13.5px] text-[#5a5952]">
                No flashcards generated for this range yet.
              </p>
            ) : (
              activeCard && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-[12px] font-mono-num text-[#5a5952]">
                    <span>
                      Card {cardIndex + 1} / {flashcards.length} · {activeCard.kind.toUpperCase()}
                    </span>
                    <span>p.{activeCard.page_number} · Click card to flip</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setCardFlipped((f) => !f)}
                    className={`w-full min-h-[190px] rounded-[16px] border p-6 text-left transition-all flex flex-col justify-between cursor-pointer ${
                      cardFlipped
                        ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                        : 'bg-white text-[#141413] border-[#141413]/15 hover:border-[#d94826]'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-mono-num uppercase tracking-wider font-semibold ${
                        cardFlipped ? 'text-[#f26b49]' : 'text-[#d94826]'
                      }`}
                    >
                      {cardFlipped ? 'Answer' : 'Prompt'}
                    </span>
                    <p className="text-[17px] md:text-[19px] leading-[1.45] font-medium my-4">
                      {cardFlipped ? activeCard.back : activeCard.front}
                    </p>
                    <span
                      className={`text-[12px] ${
                        cardFlipped ? 'text-[#a6a39a]' : 'text-[#5a5952]'
                      }`}
                    >
                      {cardFlipped ? 'Tap to see question' : 'Tap to reveal answer'}
                    </span>
                  </button>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setCardFlipped(false)
                        setCardIndex((i) => (i - 1 + flashcards.length) % flashcards.length)
                      }}
                      className="h-9 px-4 rounded-full border border-[#141413]/15 bg-white text-[13px] font-medium text-[#141413] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      Prev
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCardFlipped(false)
                        setCardIndex((i) => (i + 1) % flashcards.length)
                      }}
                      className="h-9 px-4 rounded-full bg-[#141413] text-[#f5f3ee] text-[13px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      Next
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        )}

        {tab === 'pack' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-[#5a5952]">
                Pages {scopeStart}–{scopeEnd} · Extractive summary, formula sheet &amp; quiz
              </p>
              <button
                type="button"
                onClick={loadStudyPack}
                disabled={packLoading}
                className="h-9 px-4 rounded-full border border-[#141413]/20 text-[12px] font-medium text-[#141413] hover:bg-[#141413] hover:text-[#f5f3ee] transition-colors cursor-pointer disabled:opacity-50"
              >
                {packLoading ? 'Building...' : 'Refresh Pack'}
              </button>
            </div>

            {packError && (
              <p className="text-[13px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[10px] px-3.5 py-2">
                {packError}
              </p>
            )}

            {packLoading && !pack && (
              <div className="py-8 flex items-center justify-center gap-2 text-[13px] text-[#5a5952]">
                <Loader2 className="w-4 h-4 animate-spin text-[#d94826]" />
                Extracting key takeaways and equations...
              </div>
            )}

            {pack && (
              <div className="space-y-5">
                {pack.key_terms.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {pack.key_terms.map((term) => (
                      <span
                        key={term}
                        className="px-2.5 py-1 rounded-full bg-[#eae6dc] text-[#141413] text-[12px] font-medium"
                      >
                        {term}
                      </span>
                    ))}
                  </div>
                )}

                {pack.summary.length > 0 && (
                  <div className="bg-white border border-[#141413]/10 rounded-[12px] p-4 space-y-2.5">
                    <h5 className="text-[12px] font-mono-num uppercase tracking-wider text-[#d94826]">
                      Key Takeaways
                    </h5>
                    <ul className="space-y-2">
                      {pack.summary.map((item, idx) => (
                        <li
                          key={idx}
                          className="text-[13.5px] leading-[1.55] text-[#141413] flex gap-2.5"
                        >
                          <span className="shrink-0 font-mono-num text-[11px] text-[#5a5952] pt-0.5">
                            p.{item.page_number}
                          </span>
                          <span>{item.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {pack.formulas.length > 0 && (
                  <div className="bg-[#141413] text-[#f5f3ee] rounded-[12px] p-4 space-y-2.5">
                    <h5 className="text-[12px] font-mono-num uppercase tracking-wider text-[#f26b49]">
                      Formula Cheat-Sheet
                    </h5>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {pack.formulas.map((f, idx) => (
                        <div
                          key={idx}
                          className="rounded-[10px] bg-white/6 border border-white/10 p-3 space-y-1"
                        >
                          <div className="text-[13.5px] text-white overflow-x-auto">
                            <MathText latex={f.latex} />
                          </div>
                          <p className="text-[11.5px] text-[#a6a39a]">
                            p.{f.page_number} · {f.spoken}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {pack.quiz.length > 0 && (
                  <div className="space-y-3">
                    <h5 className="text-[12px] font-mono-num uppercase tracking-wider text-[#141413]">
                      Quick Self-Check Quiz
                    </h5>
                    {pack.quiz.map((q) => {
                      const picked = selectedAnswers[q.id]
                      const answered = picked !== undefined
                      const isCorrect = picked === q.answer_index
                      return (
                        <div
                          key={q.id}
                          className="bg-white border border-[#141413]/10 rounded-[12px] p-4 space-y-2.5"
                        >
                          <p className="text-[13.5px] font-medium text-[#141413]">
                            {q.question}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {q.options.map((opt, oi) => {
                              const active = picked === oi
                              const right = answered && oi === q.answer_index
                              const wrong = active && !right
                              return (
                                <button
                                  key={oi}
                                  type="button"
                                  onClick={() =>
                                    setSelectedAnswers((prev) => ({
                                      ...prev,
                                      [q.id]: oi,
                                    }))
                                  }
                                  className={`px-3 py-2 rounded-[8px] border text-left text-[13px] transition-colors cursor-pointer ${
                                    right
                                      ? 'border-[#15803d] bg-[#f0fdf4] text-[#14532d]'
                                      : wrong
                                        ? 'border-[#b42318] bg-[#fef3f2] text-[#7a271a]'
                                        : active
                                          ? 'border-[#141413] bg-[#eae6dc]'
                                          : 'border-[#141413]/12 hover:bg-[#eae6dc]/50'
                                  }`}
                                >
                                  {opt}
                                </button>
                              )
                            })}
                          </div>
                          {answered && (
                            <p className="text-[12px] flex items-center gap-1.5 text-[#5a5952]">
                              {isCorrect ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#15803d] shrink-0" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-[#b42318] shrink-0" />
                              )}
                              <span>
                                {isCorrect ? 'Correct! ' : `Answer: ${q.options[q.answer_index]}. `}
                                {q.explanation}
                              </span>
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'podcast' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[14px] font-medium text-[#141413]">
                  Two-Voice AI Podcast Episode
                </p>
                <p className="text-[12.5px] text-[#5a5952]">
                  Converts pages {scopeStart}–{scopeEnd} into a Host (Aria) &amp; Expert (Guy) conversation via neural TTS.
                </p>
              </div>
              <button
                type="button"
                onClick={generatePodcast}
                disabled={podcastLoading}
                className="h-10 px-5 rounded-full bg-[#d94826] text-white text-[13px] font-medium inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {podcastLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                {podcastLoading ? 'Synthesizing...' : podcast ? 'Regenerate' : 'Generate Podcast'}
              </button>
            </div>

            {podcastError && (
              <p className="text-[13px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[10px] px-3.5 py-2">
                {podcastError}
              </p>
            )}

            {podcast && (
              <div className="space-y-3">
                <div className="bg-[#141413] text-[#f5f3ee] rounded-[12px] p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-white">{podcast.title}</span>
                    <span className="font-mono-num text-[#f26b49]">ON AIR · 2 VOICES</span>
                  </div>
                  <audio
                    controls
                    src={apiUrl(podcast.audio_url)}
                    className="w-full h-10"
                  />
                </div>

                <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                  {podcast.script.map((turn, idx) => (
                    <div
                      key={idx}
                      className={`rounded-[10px] p-3 text-[13px] border ${
                        turn.speaker === 'Host'
                          ? 'bg-white border-[#141413]/10'
                          : 'bg-[#eae6dc]/60 border-[#141413]/10'
                      }`}
                    >
                      <span
                        className={`text-[11px] font-mono-num uppercase tracking-wider font-semibold ${
                          turn.speaker === 'Host' ? 'text-[#d94826]' : 'text-[#141413]'
                        }`}
                      >
                        {turn.speaker}
                      </span>
                      <p className="mt-1 leading-[1.5] text-[#141413]">{turn.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
