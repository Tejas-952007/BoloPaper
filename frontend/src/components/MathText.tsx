import { useMemo } from 'react'
import katex from 'katex'

interface MathTextProps {
  latex: string
  className?: string
}

export function MathText({ latex, className = '' }: MathTextProps) {
  const html = useMemo(() => {
    const cleaned = latex.replace(/^\$\$?|\$\$?$/g, '').trim()
    try {
      return katex.renderToString(cleaned, {
        throwOnError: false,
        displayMode: false,
      })
    } catch {
      return null
    }
  }, [latex])

  if (!html) {
    return <span className={`font-mono-num ${className}`}>{latex}</span>
  }

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
