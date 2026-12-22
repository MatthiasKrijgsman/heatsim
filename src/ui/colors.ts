/** Shared colours. Diverging temperature scale: blue (cold) ↔ neutral gray (at setpoint) ↔ red (warm). */

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
export const SERIES_OTHER = '#b8bcc4'

export const ACCENT = '#257de0'
export const WARM = '#f47230'

const STOPS: [number, [number, number, number]][] = [
  [-1, hex('#0e3d7e')],
  [-0.66, hex('#2370cd')],
  [-0.33, hex('#84b9f3')],
  [0, hex('#e6e8eb')],
  [0.33, hex('#f6a39a')],
  [0.66, hex('#e5534b')],
  [1, hex('#9e1f22')],
]

/** Half-range of the temperature scale around the setpoint, K. */
export const TEMP_RANGE = 8

function hex(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function tempRGB(temp: number, setpoint: number): [number, number, number] {
  const v = Math.max(-1, Math.min(1, (temp - setpoint) / TEMP_RANGE))
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i]
    if (v <= p1) {
      const [p0, c0] = STOPS[i - 1]
      const f = (v - p0) / (p1 - p0)
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f]
    }
  }
  return STOPS[STOPS.length - 1][1]
}

export function tempCSS(temp: number, setpoint: number): string {
  const [r, g, b] = tempRGB(temp, setpoint)
  return `rgb(${r | 0}, ${g | 0}, ${b | 0})`
}

export function tempGradientCSS(): string {
  return `linear-gradient(90deg, ${STOPS.map(([p, c]) => `rgb(${c.join(',')}) ${((p + 1) / 2) * 100}%`).join(', ')})`
}

/**
 * Wall styles by what is on the other side. Boundary walls are drawn a few
 * millimetres larger ("inflate") so they win where they overlap a normal wall
 * at a corner instead of flickering against it.
 */
export const WALL_STYLES = {
  outside: { fill: '#fbfbfc', inactive: '#f1f2f4', edge: '#a3aab5', label: 'Outside wall', inflate: 0 },
  neighbour: { fill: '#c9bcef', inactive: '#d6cdf2', edge: '#7d6cc2', label: 'Party wall · heated neighbour', inflate: 0.006 },
  unheated: { fill: '#bcd4e6', inactive: '#cbdcea', edge: '#6b8ca6', label: 'Wall to unheated space', inflate: 0.004 },
  ground: { fill: '#d9cbb6', inactive: '#e3d9c8', edge: '#94805f', label: 'Wall against soil', inflate: 0.003 },
} as const
