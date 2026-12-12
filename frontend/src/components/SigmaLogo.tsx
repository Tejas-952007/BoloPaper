interface SigmaLogoProps {
  size?: number
  className?: string
  showTile?: boolean
}

/**
 * Custom geometric SigmaFM brand mark:
 * crisp summation Σ paired with three live FM waveform bars.
 */
export function SigmaLogo({
  size = 24,
  className = '',
  showTile = true,
}: SigmaLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {showTile && (
        <rect
          x="1"
          y="1"
          width="30"
          height="30"
          rx="8"
          fill="#d94826"
        />
      )}
      {/* Geometric Sigma */}
      <path
        d="M17.5 8.5H9L14.5 16L9 23.5H17.5"
        stroke={showTile ? '#fdfcf9' : 'currentColor'}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Three FM broadcast waveform bars */}
      <line
        x1="20.5"
        y1="12.5"
        x2="20.5"
        y2="19.5"
        stroke={showTile ? '#fdfcf9' : '#d94826'}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <line
        x1="24"
        y1="9.5"
        x2="24"
        y2="22.5"
        stroke={showTile ? '#fdfcf9' : '#d94826'}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <line
        x1="27.5"
        y1="14"
        x2="27.5"
        y2="18"
        stroke={showTile ? '#fdfcf9' : '#d94826'}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  )
}
