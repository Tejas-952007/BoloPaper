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
}
