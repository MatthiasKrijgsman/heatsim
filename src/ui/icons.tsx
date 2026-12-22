/** A simple pitched-roof glyph. */
export function RoofIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M2 13 12 5l10 8" />
      <path d="M5 11v8h14v-8" />
      <path d="M9 19v-5h6v5" strokeOpacity={0.45} />
    </svg>
  )
}

/** A staircase seen from the side. */
export function StairsIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M3 20h5v-5h5v-5h5V5h3" />
    </svg>
  )
}

/** A dormer sticking out of a slope. */
export function DormerIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M2 20 14 4l8 11" strokeOpacity={0.45} />
      <path d="M6 9h8v11H6z" />
      <path d="M10 12v5" />
    </svg>
  )
}
