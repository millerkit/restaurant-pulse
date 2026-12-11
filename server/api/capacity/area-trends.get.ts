// Weekly covers/night trend per seating area (last TREND_WEEKS complete Mon-Sun weeks) for the Covers &
// Spend page's trend section. Moved here 2026-11-12 from server/api/revenue-modeling.get.ts (the What-If
// page), since it is a read-only look at what actually happened, not simulation input.
//
// Rules (fixed 2026-11-13 after the Nov 12 buyout showed as a Dining Room collapse):
// - Only complete weeks. The week in progress is mostly weeknights so far and read as a false dip.
// - Regular nights only, and every regular night counts for every area open that night (a missing row
//   is 0 covers). The rules live in server/utils/regular-nights.ts (2026-12-10), shared with the month
//   card and Recent table on the same page.
// - Chef's Counter never operates Sundays (2026-11-14), so Sundays never count for it; its Tuesday closure
//   from 2026-12-01 comes from closed_dows. Single nights an area was used for something else (a private
//   no-revenue event) are listed in area_night_exclusions and skipped for that area only.
// - Spend per guest by area (2026-12-11, Kit): Toast check revenue ÷ the area's guests over the same nights,
//   pooled per week (a week under MIN_SPEND_COVERS guests has no point) and over the last/prior 4 weeks.
import { areaOpenChecker, loadAreaNights, loadRegularNights, seasonalCapacity, type RegularNightArea } from '../../utils/regular-nights'

const TREND_WEEKS = 12
const MIN_SPEND_COVERS = 10
type Sum = { covers: number, revenue: number, nights: number }
type AreaTrend = {
  areaId: number, areaName: string, capacity: number | null,
  recent4WeekCoversPerNight: number | null,
  prior4WeekCoversPerNight: number | null,
  recent4WeekSpendPerGuest: number | null,
  prior4WeekSpendPerGuest: number | null,
  plannedSpendPerGuest: number,
  points: { weekStart: string, nights: number, coversPerNight: number | null, spendPerGuest: number | null }[]
}

type WeekdayRow = { dow: number, nights: number, avgCovers: number | null, recent4Nights: number, recent4AvgCovers: number | null }

const addDays = (d: string, n: number): string => {
  const dt = new Date(`${d}T00:00:00Z`)
  dt.setUTCDate(dt.getUTCDate() + n)
  return dt.toISOString().slice(0, 10)
}
const weekday = (d: string): number => new Date(`${d}T00:00:00Z`).getUTCDay()
const weekStart = (d: string): string => addDays(d, -((weekday(d) + 6) % 7))

export default defineEventHandler(() => {
  const db = useDb()
  const areas = db.prepare(`
    SELECT id, name, capacity_nov_apr, capacity_may_oct, closed_dows, closed_from,
      per_cover_revenue_food + per_cover_revenue_beverage AS plannedSpend
    FROM capacity_areas ORDER BY id
  `).all() as (RegularNightArea & { plannedSpend: number })[]
  const { date: asOfAreaDate } = db.prepare('SELECT MAX(date) AS date FROM daily_toast_area_metrics').get() as { date: string | null }
  if (!asOfAreaDate) return { asOfAreaDate, throughDate: null, excludedNights: [], areaTrends: [] as AreaTrend[], byWeekday: [] as WeekdayRow[] }

  // Last complete week ends on the Sunday on/before the last synced date.
  const lastSunday = weekday(asOfAreaDate) === 0 ? asOfAreaDate : addDays(asOfAreaDate, -weekday(asOfAreaDate))
  const firstWeek = addDays(weekStart(lastSunday), -7 * (TREND_WEEKS - 1))
  const weeks = Array.from({ length: TREND_WEEKS }, (_, i) => addDays(firstWeek, 7 * i))

  const { dates: openDates, leftOut: excludedNights, coversByDate } = loadRegularNights(db, firstWeek, lastSunday)
  const areaNights = loadAreaNights(db, firstWeek, lastSunday)
  const areaOpen = areaOpenChecker(db, firstWeek, lastSunday)

  const pool = (list: (Sum | undefined)[]): number | null => {
    const c = list.reduce((t, s) => t + (s?.covers ?? 0), 0)
    const n = list.reduce((t, s) => t + (s?.nights ?? 0), 0)
    return n > 0 ? c / n : null
  }
  const spendOf = (list: (Sum | undefined)[]): number | null => {
    const c = list.reduce((t, s) => t + (s?.covers ?? 0), 0)
    const r = list.reduce((t, s) => t + (s?.revenue ?? 0), 0)
    return c >= MIN_SPEND_COVERS ? r / c : null
  }

  const areaTrends: AreaTrend[] = areas.map((a) => {
    const sums = new Map<string, Sum>()
    for (const d of openDates) {
      if (!areaOpen(a, d)) continue
      const w = weekStart(d)
      const s = sums.get(w) ?? { covers: 0, revenue: 0, nights: 0 }
      const r = areaNights.get(`${d}|${a.id}`)
      s.covers += r?.covers ?? 0
      s.revenue += r?.revenue ?? 0
      s.nights += 1
      sums.set(w, s)
    }
    const points = weeks.map((w) => {
      const s = sums.get(w)
      return { weekStart: w, nights: s?.nights ?? 0, coversPerNight: s && s.nights > 0 ? s.covers / s.nights : null, spendPerGuest: spendOf([s]) }
    })
    // Pooled by nights (not an average of weekly averages).
    return {
      areaId: a.id,
      areaName: a.name,
      // Capacity shown beside the trend = the area's capacity in the latest synced month (null = closed now).
      capacity: seasonalCapacity(a, asOfAreaDate),
      recent4WeekCoversPerNight: pool(weeks.slice(-4).map(w => sums.get(w))),
      prior4WeekCoversPerNight: pool(weeks.slice(-8, -4).map(w => sums.get(w))),
      recent4WeekSpendPerGuest: spendOf(weeks.slice(-4).map(w => sums.get(w))),
      prior4WeekSpendPerGuest: spendOf(weeks.slice(-8, -4).map(w => sums.get(w))),
      plannedSpendPerGuest: a.plannedSpend,
      points
    }
  })

  // Whole-restaurant covers by weekday (Tue-Sun), same regular nights as above; "recent" = last 4 weeks.
  const recentStart = weeks[weeks.length - 4]!
  const byWeekday: WeekdayRow[] = [2, 3, 4, 5, 6, 0].map((dow) => {
    const all = openDates.filter(d => weekday(d) === dow)
    const rec = all.filter(d => d >= recentStart)
    const avg = (l: string[]) => l.length ? l.reduce((t, d) => t + (coversByDate.get(d) ?? 0), 0) / l.length : null
    return { dow, nights: all.length, avgCovers: avg(all), recent4Nights: rec.length, recent4AvgCovers: avg(rec) }
  })

  return { asOfAreaDate, throughDate: lastSunday, excludedNights, areaTrends, byWeekday }
})
