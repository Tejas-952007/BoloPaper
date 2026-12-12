import { useEffect, useState } from 'react'
import { ArrowLeft, BookOpen, Flag, Globe, Loader2, Play, Search, Sparkles, User } from 'lucide-react'
import { apiFetch, apiUrl, formatNetworkError } from '../lib/api'
import type { AudiobookJobStatus, CreatorProfile } from '../types'
import { AiStudyPanel } from './AiStudyPanel'

const CATEGORIES = [
  'All',
  'Mathematics',
  'Research Paper',
  'Textbook',
  'Business',
  'Legal',
  'Fiction',
  'General',
]

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'SF'
}

export function PublicLibrary() {
  const [books, setBooks] = useState<AudiobookJobStatus[]>([])
  const [creators, setCreators] = useState<CreatorProfile[]>([])
  const [activeCreator, setActiveCreator] = useState<CreatorProfile | null>(null)
  const [category, setCategory] = useState('All')
  const [creatorQuery, setCreatorQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<AudiobookJobStatus | null>(null)
  const [reportingOpen, setReportingOpen] = useState(false)
  const [reportReason, setReportReason] = useState('Copyright / Piracy')
  const [reportStatus, setReportStatus] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const loadCreators = async () => {
      try {
        const res = await apiFetch('/api/creators')
        if (res.ok && active) {
          setCreators((await res.json()) as CreatorProfile[])
        }
      } catch {
        // non-fatal
      }
    }
    void loadCreators()
    const normalizedQuery = creatorQuery.trim().toLowerCase().replace(/^@/, '')
  const filteredCreators = normalizedQuery
    ? creators.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.username || '').toLowerCase().includes(normalizedQuery),
      )
    : creators

  return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        if (activeCreator) {
          const res = await apiFetch(`/api/creators/${encodeURIComponent(activeCreator.id)}`)
          if (!res.ok) throw new Error('Could not load creator profile')
          const data = (await res.json()) as {
            creator: CreatorProfile
            books: AudiobookJobStatus[]
          }
          if (active) {
            setActiveCreator(data.creator)
            setBooks(data.books)
            setSelected(data.books[0] || null)
          }
          return
        }
        const query = category === 'All' ? '' : `?category=${encodeURIComponent(category)}`
        const res = await apiFetch(`/api/public/jobs${query}`)
        if (!res.ok) throw new Error('Could not load public library')
        const rows = (await res.json()) as AudiobookJobStatus[]
        if (active) {
          setBooks(rows)
          if (rows.length > 0 && (!selected || !rows.some((b) => b.job_id === selected.job_id))) {
            setSelected(rows[0])
          } else if (rows.length === 0) {
            setSelected(null)
          }
        }
      } catch (err) {
        if (active) {
          setError(formatNetworkError(err, 'Failed to load public books'))
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    const normalizedQuery = creatorQuery.trim().toLowerCase().replace(/^@/, '')
  const filteredCreators = normalizedQuery
    ? creators.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.username || '').toLowerCase().includes(normalizedQuery),
      )
    : creators

  return () => {
      active = false
    }
  }, [category, activeCreator?.id])

  const openCreator = (creatorId: string, fallbackName?: string | null) => {
    const existing = creators.find((c) => c.id === creatorId)
    setActiveCreator(
      existing || {
        id: creatorId,
        name: fallbackName || 'Creator',
        joined_at: '',
        book_count: 0,
        total_pages: 0,
      },
    )
    setReportStatus(null)
    setReportingOpen(false)
  }

  const handleReport = async () => {
    if (!selected) return
    setReportStatus(null)
    try {
      const res = await apiFetch(`/api/public/jobs/${selected.job_id}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reportReason }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Could not submit report')
      }
      const data = (await res.json()) as { auto_hidden: boolean }
      setReportingOpen(false)
      setReportStatus(
        data.auto_hidden
          ? 'Thank you — this document reached the report threshold and was moved to Unlisted for review.'
          : 'Report submitted. Our moderation log has recorded this item.',
      )
      if (data.auto_hidden) {
        setBooks((prev) => prev.filter((b) => b.job_id !== selected.job_id))
        setSelected(null)
      }
    } catch (err) {
      setReportStatus(formatNetworkError(err, 'Failed to report document'))
    }
  }

  const normalizedQuery = creatorQuery.trim().toLowerCase().replace(/^@/, '')
  const filteredCreators = normalizedQuery
    ? creators.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.username || '').toLowerCase().includes(normalizedQuery),
      )
    : creators

  return (
    <div className="space-y-6">
      {/* Spotify-Style Active Creator Banner OR Creators Strip */}
      {activeCreator ? (
        <div className="rounded-[20px] bg-[#141413] text-[#f5f3ee] p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-[#d94826] text-white font-display text-[22px] font-semibold flex items-center justify-center shrink-0">
              {initials(activeCreator.name)}
            </div>
            <div>
              <p className="text-[11px] font-mono-num uppercase tracking-wider text-[#f26b49]">
                Creator Profile
              </p>
              <h2 className="font-display text-[26px] md:text-[32px] font-semibold leading-tight">
                {activeCreator.name}
              </h2>
              <p className="mt-0.5 text-[13px] font-mono-num text-[#a6a39a]">
                {activeCreator.username ? `@${activeCreator.username} · ` : ''}
                {activeCreator.book_count} public audiobooks · {activeCreator.total_pages} pages
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveCreator(null)}
            className="h-10 px-4 rounded-full bg-white/10 border border-white/15 text-[#f5f3ee] text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-white/20 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            All Public Books
          </button>
        </div>
      ) : (
        creators.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] font-mono-num uppercase tracking-wider text-[#5a5952] font-semibold">
                Featured Creators ({filteredCreators.length})
              </p>
              <div className="relative w-full sm:w-[260px]">
                <Search className="w-3.5 h-3.5 text-[#5a5952] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={creatorQuery}
                  onChange={(e) => setCreatorQuery(e.target.value)}
                  placeholder="Search creator or @username..."
                  aria-label="Search creators by name or username"
                  className="w-full h-9 pl-8 pr-3 rounded-full bg-white border border-[#141413]/12 text-[12.5px] text-[#141413] placeholder:text-[#5a5952]/70 focus:outline-none focus:border-[#d94826]"
                />
              </div>
            </div>
            {filteredCreators.length === 0 ? (
              <p className="text-[12.5px] text-[#5a5952]">
                No creator found matching &ldquo;{creatorQuery}&rdquo;.
              </p>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {filteredCreators.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openCreator(c.id, c.name)}
                    className="shrink-0 flex items-center gap-2.5 rounded-full bg-white border border-[#141413]/12 pl-1.5 pr-4 py-1.5 hover:border-[#d94826] transition-colors cursor-pointer"
                  >
                    <span className="w-8 h-8 rounded-full bg-[#141413] text-[#f5f3ee] text-[12px] font-semibold flex items-center justify-center">
                      {initials(c.name)}
                    </span>
                    <span className="text-left">
                      <span className="block text-[13px] font-semibold text-[#141413] leading-tight">
                        {c.name}
                      </span>
                      <span className="block text-[10.5px] font-mono-num text-[#5a5952]">
                        {c.username ? `@${c.username} · ` : ''}
                        {c.book_count} {c.book_count === 1 ? 'book' : 'books'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      )}

      {!activeCreator && (
        <div className="flex flex-wrap items-center gap-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium border transition-colors cursor-pointer ${
                category === cat
                  ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                  : 'bg-white text-[#5a5952] border-[#141413]/12 hover:text-[#141413]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="text-[13px] text-[#b42318] bg-[#fef3f2] border border-[#fecdca] rounded-[12px] px-4 py-3">
          {error}
        </p>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-[14px] text-[#5a5952]">
          <Loader2 className="w-4 h-4 animate-spin text-[#d94826]" />
          Loading public library...
        </div>
      ) : books.length === 0 ? (
        <div className="rounded-[18px] border border-dashed border-[#141413]/20 bg-[#f7f5f0] p-10 text-center space-y-2">
          <Globe className="w-7 h-7 mx-auto text-[#d94826]" />
          <p className="font-display text-[18px] font-medium text-[#141413]">
            {activeCreator
              ? `${activeCreator.name} has no public audiobooks yet`
              : `No public books in ${category} yet`}
          </p>
          <p className="text-[14px] text-[#5a5952] max-w-md mx-auto">
            Open any book in My Library and switch its visibility to <strong>Public</strong> to publish it on your creator profile.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
          <div className="space-y-2.5">
            {books.map((book) => {
              const isSelected = selected?.job_id === book.job_id
              const normalizedQuery = creatorQuery.trim().toLowerCase().replace(/^@/, '')
  const filteredCreators = normalizedQuery
    ? creators.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.username || '').toLowerCase().includes(normalizedQuery),
      )
    : creators

  return (
                <button
                  key={book.job_id}
                  type="button"
                  onClick={() => setSelected(book)}
                  className={`w-full text-left rounded-[14px] border p-4 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#141413] text-[#f5f3ee] border-[#141413]'
                      : 'bg-white text-[#141413] border-[#141413]/12 hover:border-[#d94826]/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-display text-[15px] font-semibold line-clamp-1">
                      {book.title}
                    </p>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-mono-num uppercase ${
                        isSelected
                          ? 'bg-[#d94826] text-white'
                          : 'bg-[#eae6dc] text-[#141413]'
                      }`}
                    >
                      {book.category || 'General'}
                    </span>
                  </div>
                  <p
                    className={`mt-1 text-[12px] font-mono-num ${
                      isSelected ? 'text-[#a6a39a]' : 'text-[#5a5952]'
                    }`}
                  >
                    {book.creator_username
                      ? `@${book.creator_username} · `
                      : book.creator_name
                        ? `by ${book.creator_name} · `
                        : ''}
                    {book.total_pages}p · {book.chapters.length} ch
                  </p>
                </button>
              )
            })}
          </div>

          {selected && (
            <div className="space-y-4">
              <div className="bg-white border border-[#141413]/12 rounded-[16px] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-mono-num uppercase tracking-wider text-[#d94826]">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{selected.category || 'General'}</span>
                      <span>·</span>
                      <span>Public</span>
                    </div>
                    <h3 className="mt-1 font-display text-[22px] font-semibold text-[#141413]">
                      {selected.title}
                    </h3>
                    {selected.creator_id && selected.creator_name && !activeCreator && (
                      <button
                        type="button"
                        onClick={() => openCreator(selected.creator_id!, selected.creator_name)}
                        className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#5a5952] hover:text-[#d94826] cursor-pointer"
                      >
                        <User className="w-3.5 h-3.5" />
                        Published by <span className="underline">{selected.creator_name}</span>
                        {selected.creator_username ? (
                          <span className="font-mono-num text-[12px] text-[#5a5952]">
                            @{selected.creator_username}
                          </span>
                        ) : null}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eae6dc] text-[12px] font-medium text-[#141413]">
                      <Sparkles className="w-3.5 h-3.5 text-[#d94826]" />
                      Read-only Share
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setReportingOpen((o) => !o)
                        setReportStatus(null)
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full border border-[#141413]/15 text-[12px] font-medium text-[#5a5952] hover:text-[#b42318] hover:border-[#b42318]/40 cursor-pointer"
                    >
                      <Flag className="w-3 h-3" />
                      Report
                    </button>
                  </div>
                </div>

                {reportingOpen && (
                  <div className="rounded-[12px] border border-[#fecdca] bg-[#fef3f2] p-3.5 flex flex-wrap items-center gap-2.5">
                    <select
                      aria-label="Report reason"
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      className="h-9 px-3 rounded-full bg-white border border-[#fecdca] text-[12.5px] text-[#141413]"
                    >
                      <option>Copyright / Piracy</option>
                      <option>Private Info / PII</option>
                      <option>Inappropriate Content</option>
                      <option>Spam / Fake PDF</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleReport()}
                      className="h-9 px-4 rounded-full bg-[#b42318] text-white text-[12.5px] font-medium cursor-pointer"
                    >
                      Submit Report
                    </button>
                  </div>
                )}

                {reportStatus && (
                  <p className="text-[12.5px] text-[#141413] bg-[#eae6dc]/60 border border-[#141413]/10 rounded-[10px] px-3.5 py-2">
                    {reportStatus}
                  </p>
                )}

                {selected.chapters.length > 0 && selected.audio_available ? (
                  <div className="space-y-2.5">
                    {selected.chapters.slice(0, 5).map((ch, idx) => (
                      <div
                        key={idx}
                        className="rounded-[12px] border border-[#141413]/10 bg-[#f5f3ee] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="font-medium text-[#141413] inline-flex items-center gap-1.5">
                            <Play className="w-3.5 h-3.5 text-[#d94826]" />
                            {ch.title}
                          </span>
                          <span className="font-mono-num text-[11.5px] text-[#5a5952]">
                            p.{ch.start_page}–{ch.end_page}
                          </span>
                        </div>
                        <audio controls src={apiUrl(ch.audio_url)} className="w-full h-9" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13.5px] text-[#5a5952]">
                    Audio chapters are still processing or unavailable for preview, but you can still ask questions and study below.
                  </p>
                )}
              </div>

              <AiStudyPanel
                jobId={selected.job_id}
                title={selected.title}
                startPage={1}
                endPage={Math.max(1, selected.total_pages)}
                totalPages={Math.max(1, selected.total_pages)}
                chapters={selected.chapters}
                category={selected.category}
                visibility={selected.visibility}
                isOwner={false}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
