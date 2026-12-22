export const euro = (v: number) => `${v < 0 ? '−' : ''}€${Math.abs(Math.round(v)).toLocaleString()}`

export const co2 = (kg: number) => (Math.abs(kg) >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${Math.round(kg)} kg`)

/** Years until an investment has paid itself back, or null when it never does. */
export function payback(cost: number, subsidy: number, savesPerYear: number): number | null {
  const net = Math.max(0, cost - subsidy)
  if (net === 0) return 0
  return savesPerYear > 1 ? net / savesPerYear : null
}

export const fmtYears = (y: number | null) => (y === null ? 'Not from savings' : y === 0 ? 'Right away' : y > 60 ? 'Over 60 years' : `${y < 10 ? y.toFixed(1) : Math.round(y)} years`)
