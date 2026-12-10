import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { PdfAnalysisResponse } from '../types'

interface AnalyticsSectionProps {
  data: PdfAnalysisResponse
}

export function AnalyticsSection({ data }: AnalyticsSectionProps) {
  const { analytics } = data
  const est15x = Math.max(0.1, Number((analytics.estimated_minutes / 1.5).toFixed(1)))
  const maxMathCount = Math.max(
    1,
    ...(analytics.math_breakdown?.map((m) => m.count) ?? [1]),
  )

  return (
    <div className="space-y-8">
      {/* 6 Crisp Telemetry Readouts */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Total Words</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#22261f]">
            {analytics.total_words.toLocaleString()}
          </p>
          <p className="mt-1 text-[12px] text-[#5a5c53]">
            {data.processed_pages} / {data.total_pages} pages
          </p>
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Math Segments</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#2e5b44]">
            {analytics.math_segments}
          </p>
          <p className="mt-1 text-[12px] text-[#5a5c53]">
            {analytics.formula_density_pct}% formula share
          </p>
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Listening Time</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#22261f]">
            {analytics.estimated_minutes}m
          </p>
          <p className="mt-1 text-[12px] font-mono-num text-[#5a5c53]">
            {est15x}m at 1.5x speed
          </p>
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Avg / Page</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#22261f]">
            {analytics.avg_words_per_page ?? Math.round(analytics.total_words / Math.max(data.processed_pages, 1))}
          </p>
          <p className="mt-1 text-[12px] text-[#5a5c53]">Words per page</p>
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Readability</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#22261f]">
            {analytics.readability_score ?? '—'}
          </p>
          <p className="mt-1 text-[12px] text-[#2e5b44] font-medium">
            {analytics.readability_label ?? 'Flesch Ease'}
          </p>
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-4 sm:p-5">
          <p className="text-[12.5px] font-medium text-[#5a5c53]">Vocab Richness</p>
          <p className="mt-1.5 font-display text-[24px] sm:text-[28px] font-semibold font-mono-num text-[#22261f]">
            {analytics.lexical_diversity_pct ?? 0}%
          </p>
          <p className="mt-1 text-[12px] text-[#5a5c53]">Unique word ratio</p>
        </div>
      </div>

      {/* Primary Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Page-by-Page Words + Math Segments Composed Chart */}
        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-6">
          <div className="mb-4">
            <h3 className="font-display text-[18px] font-semibold text-[#22261f]">
              Page-by-Page Volume &amp; Math Load
            </h3>
            <p className="text-[14px] text-[#5a5c53]">
              Words (bars) vs. math segments (green line) per page in {data.filename}
            </p>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={analytics.page_stats}>
                <CartesianGrid strokeDasharray="3 3" stroke="#22261f18" vertical={false} />
                <XAxis
                  dataKey="page"
                  tick={{ fill: '#22261f', fontSize: 12 }}
                  axisLine={{ stroke: '#22261f25' }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: '#22261f', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: '#2e5b44', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#22261f',
                    border: 'none',
                    borderRadius: '8px',
                    color: '#efe9e0',
                    fontSize: '13px',
                  }}
                  itemStyle={{ color: '#efe9e0' }}
                  labelStyle={{ color: '#86efac' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  yAxisId="left"
                  name="Words"
                  dataKey="words"
                  fill="#22261f"
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  name="Math Segments"
                  dataKey="math_segments"
                  stroke="#2e5b44"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: '#2e5b44' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Paper WER Benchmark */}
        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-6">
          <div className="mb-4">
            <h3 className="font-display text-[18px] font-semibold text-[#22261f]">
              Word Error Rate (Lower is Better)
            </h3>
            <p className="text-[14px] text-[#5a5c53]">
              Benchmark on mathematical documents
            </p>
          </div>
          <div className="h-[220px] sm:h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.wer_benchmark} layout="vertical" margin={{ left: 0, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#22261f18" horizontal={false} />
                <XAxis
                  type="number"
                  domain={[0, 0.7]}
                  tick={{ fill: '#22261f', fontSize: 11 }}
                  axisLine={{ stroke: '#22261f25' }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="system"
                  width={94}
                  tick={{ fill: '#22261f', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#22261f',
                    border: 'none',
                    borderRadius: '8px',
                    color: '#efe9e0',
                    fontSize: '13px',
                  }}
                  itemStyle={{ color: '#efe9e0' }}
                  labelStyle={{ color: '#86efac' }}
                />
                <Bar dataKey="wer" radius={[0, 4, 4, 0]}>
                  {analytics.wer_benchmark.map((entry) => (
                    <Cell
                      key={entry.system}
                      fill={entry.system.includes('BoloPaper') ? '#2e5b44' : '#22261f38'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-3 text-[12.5px] text-[#5a5c53]">
            Reported in Hyeon et al., MathReader (arXiv 2501.07088). Not measured on BoloPaper yet.
          </p>
        </div>
      </div>

      {/* Detailed Breakdown Row: Math Symbol Categories + Top 5 Densest Pages */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-6">
          <h3 className="font-display text-[18px] font-semibold text-[#22261f]">
            Notation &amp; Symbol Breakdown
          </h3>
          <p className="text-[14px] text-[#5a5c53] mb-4">
            Detected mathematical operators and symbols normalized for speech
          </p>
          {analytics.math_breakdown && analytics.math_breakdown.length > 0 ? (
            <div className="space-y-3">
              {analytics.math_breakdown.map((item) => (
                <div key={item.category} className="space-y-1">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#22261f] font-medium">{item.category}</span>
                    <span className="font-mono-num text-[#2e5b44] font-semibold">
                      {item.count}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#22261f]/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#2e5b44]"
                      style={{
                        width: `${Math.max(8, (item.count / maxMathCount) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[14px] text-[#5a5c53]">
              Mostly prose content — minimal mathematical notation detected in preview pages.
            </p>
          )}
        </div>

        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-6">
          <h3 className="font-display text-[18px] font-semibold text-[#22261f]">
            Densest Pages (Highest Math &amp; Word Load)
          </h3>
          <p className="text-[14px] text-[#5a5c53] mb-4">
            Pages requiring the most listening focus
          </p>
          {analytics.densest_pages && analytics.densest_pages.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13.5px]">
                <thead>
                  <tr className="border-b border-[#22261f]/12 text-[#5a5c53]">
                    <th className="pb-2 font-medium">Page</th>
                    <th className="pb-2 font-medium">Words</th>
                    <th className="pb-2 font-medium">Math Segments</th>
                    <th className="pb-2 font-medium text-right">Est. Audio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#22261f]/8 font-mono-num">
                  {analytics.densest_pages.map((p) => (
                    <tr key={p.page}>
                      <td className="py-2.5 font-semibold text-[#22261f]">{p.page}</td>
                      <td className="py-2.5 text-[#22261f]/85">{p.words}</td>
                      <td className="py-2.5 text-[#2e5b44] font-medium">
                        {p.math_segments}
                      </td>
                      <td className="py-2.5 text-right text-[#5a5c53]">
                        {Math.max(0.2, Number((p.words / 150).toFixed(1)))}m
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[14px] text-[#5a5c53]">No page stats available.</p>
          )}
        </div>
      </div>

      {/* Top Keywords */}
      {analytics.top_keywords.length > 0 && (
        <div className="bg-[#f7f3ec] border border-[#22261f]/12 rounded-[14px] p-5 flex flex-wrap items-center gap-2.5">
          <span className="text-[13px] font-medium text-[#5a5c53] mr-2">
            Top Document Terms:
          </span>
          {analytics.top_keywords.map((item) => (
            <span
              key={item.keyword}
              className="px-3 py-1 rounded-full bg-[#efe9e0] border border-[#22261f]/12 text-[13px] text-[#22261f]"
            >
              {item.keyword}{' '}
              <span className="font-mono-num text-[#5a5c53]">({item.count})</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
