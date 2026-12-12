export interface TranslatedSegment {
  kind: 'text' | 'math'
  original: string
  spoken: string
}

export interface PageResult {
  page_number: number
  raw_text: string
  spoken_text: string
  segments: TranslatedSegment[]
  word_count: number
  math_count: number
}

export interface KeywordItem {
  keyword: string
  count: number
}

export interface PageStat {
  page: string
  words: number
  math_segments: number
}

export interface WerBenchmarkItem {
  system: string
  wer: number
  note: string
}

export interface MathBreakdownItem {
  category: string
  count: number
}

export interface PdfAnalysisResponse {
  filename: string
  total_pages: number
  processed_pages: number
  analytics: {
    total_words: number
    math_segments: number
    formula_density_pct: number
    estimated_minutes: number
    readability_score?: number
    readability_label?: string
    lexical_diversity_pct?: number
    avg_words_per_page?: number
    math_breakdown?: MathBreakdownItem[]
    densest_pages?: PageStat[]
    top_keywords: KeywordItem[]
    page_stats: PageStat[]
    wer_benchmark: WerBenchmarkItem[]
  }
  pages: PageResult[]
}

export interface VoiceOption {
  id: string
  label: string
}

export interface WordTiming {
  word: string
  start: number
  end: number
  page?: number
}

export interface PdfWordBox {
  x0: number
  y0: number
  x1: number
  y1: number
  text: string
}

export interface PdfPageLayout {
  width: number
  height: number
  words: PdfWordBox[]
}

export interface AudiobookChapter {
  title: string
  start_page: number
  end_page: number
  audio_url: string
  duration_sec: number
}

export interface LiveAnalytics {
  processed_pages: number
  total_words: number
  math_segments: number
  formula_density_pct: number
  estimated_minutes: number
  avg_words_per_page?: number
  densest_pages?: PageStat[]
  page_stats: PageStat[]
}

export interface AudiobookJobStatus {
  job_id: string
  title: string
  visibility?: 'private' | 'public' | 'unlisted'
  category?: string
  is_owner?: boolean
  creator_id?: string | null
  creator_name?: string | null
  creator_username?: string | null
  status: 'queued' | 'running' | 'done' | 'failed'
  progress: number
  done_pages: number
  total_pages: number
  voice: string
  rate: string
  error: string | null
  created_at?: string
  chapters: AudiobookChapter[]
  skipped_pages: number[]
  live_analytics?: LiveAnalytics | null
  audio_available?: boolean
  pdf_available?: boolean
  pdf_url?: string | null
}

export interface RagCitation {
  page_number: number
  score: number
  snippet: string
}

export interface FormulaItem {
  latex: string
  spoken: string
  page_number: string
}

export interface RagAnswerSection {
  title: string
  items: string[]
}

export interface RagAnswer {
  question: string
  intent?: string
  scope?: string
  engine: string
  answer: string
  sections?: RagAnswerSection[]
  citations: RagCitation[]
  formulas: FormulaItem[]
  follow_ups?: string[]
}

export interface QuizQuestion {
  id: string
  page_number: number
  question: string
  options: string[]
  answer_index: number
  explanation: string
}

export interface FlashcardItem {
  id: string
  kind: 'formula' | 'concept'
  page_number: string
  front: string
  back: string
}

export interface StudyPack {
  title: string
  engine: string
  range: { start_page: number; end_page: number }
  key_terms: string[]
  summary: { page_number: number; text: string }[]
  formulas: FormulaItem[]
  quiz: QuizQuestion[]
  flashcards?: FlashcardItem[]
}

export interface UnderstandResponse {
  input: string
  kind: 'math' | 'text'
  spoken: string
  explanation: string
  example: string
  key_terms: string[]
  tts_text: string
}

export interface PodcastTurn {
  speaker: 'Host' | 'Expert'
  voice: string
  text: string
}

export interface PodcastResponse {
  title: string
  engine: string
  audio_url: string
  script: PodcastTurn[]
}

export interface AuthUser {
  id: string
  name: string
  username?: string
  email: string
  created_at: string
}

export interface CreatorProfile {
  id: string
  name: string
  username?: string
  joined_at: string
  book_count: number
  total_pages: number
}
