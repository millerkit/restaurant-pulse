// Seasonal Trends page helpers (app/pages/historical.vue). The page shows each month as a % of a
// typical month at the same location (server/utils/capacity-history.ts, `buildSeries`), for guests
// per night, last year and this year, in one shaded table.

export type SeasonPoint = {
  year: number, month: number, indexPct: number, value: number,
  openDays: number, location: 'massAve' | 'cambridgeSt', partial: boolean, inProgress: boolean
}
export type SeasonMetric = 'covers'

export const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// Shading: under 5 points from typical is left plain (no tint, no ▲/▼). Two steps per side, so
// the opposite arms stay apart for a red-green color-blind reader (checked with the dataviz
// validator, 2026-12-07); every cell also prints its signed difference (+15%, −12%).
export const SEASON_MARK_MIN = 5
export const SEASON_STRONG_MIN = 15
export function seasonTint(indexPct: number): { side: 'up' | 'down' | null, strong: boolean } {
  const d = indexPct - 100
  if (Math.abs(d) < SEASON_MARK_MIN) return { side: null, strong: false }
  return { side: d > 0 ? 'up' : 'down', strong: Math.abs(d) >= SEASON_STRONG_MIN }
}

// A month as its difference from a typical month: "+15%", "−12%", "0%" (true minus sign).
export function formatSeasonDiff(indexPct: number): string {
  const d = Math.round(indexPct - 100)
  return d > 0 ? `+${d}%` : d < 0 ? `\u2212${-d}%` : '0%'
}

export function formatSeasonValue(metric: SeasonMetric, value: number): string {
  return `${Math.round(value)} guests a night`
}

// The average index per calendar month across the years shown, leaving out a month still under way.
function averageByMonth(series: SeasonPoint[]): (number | null)[] {
  return Array.from({ length: 12 }, (_, i) => {
    const pts = series.filter(p => p.month === i + 1 && !p.inProgress)
    return pts.length ? pts.reduce((s, p) => s + p.indexPct, 0) / pts.length : null
  })
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
function pctRange(devs: number[]): string {
  const lo = Math.round(Math.min(...devs))
  const hi = Math.round(Math.max(...devs))
  return lo === hi ? `about ${lo}%` : `${lo}–${hi}%`
}

// One plain sentence (2026-12-12, Kit): which months bring the most and fewest guests a night
// (guest counts are the measure of busy; sales and spend per guest moved with how QuickBooks
// coded buyouts and events, so they are not shown). Rules-based; empty when there isn't enough history.
export function seasonHeadline(covers: SeasonPoint[]): string[] {
  const guests = averageByMonth(covers)
  const known = guests.map((v, i) => ({ month: i, v })).filter((x): x is { month: number, v: number } => x.v != null)
  if (known.length < 9) return []
  const sorted = [...known].sort((a, b) => b.v - a.v)
  const busy = sorted.slice(0, 3).filter(x => x.v - 100 >= SEASON_MARK_MIN)
  const slow = sorted.slice(-3).reverse().filter(x => 100 - x.v >= SEASON_MARK_MIN)
  const out: string[] = []
  const busyText = busy.length
    ? `Over the last two years, the busiest months were ${joinNames(busy.map(x => MONTH_FULL[x.month]!))}, ${pctRange(busy.map(x => x.v - 100))} above a typical month for guests`
    : null
  const slowText = slow.length
    ? `${busyText ? 'the slowest were' : 'Over the last two years, the slowest months were'} ${joinNames(slow.map(x => MONTH_FULL[x.month]!))}, ${pctRange(slow.map(x => 100 - x.v))} below`
    : null
  if (busyText && slowText) out.push(`${busyText}; ${slowText}.`)
  else if (busyText || slowText) out.push(`${busyText ?? slowText}.`)
  else out.push('Over the last two years, guests a night stayed within 5% of a typical month all year.')

  return out
}
