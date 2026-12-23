// Real per-area actuals (covers + $/cover) for this month and last month,
// shown on the Edit Capacity page next to the aspirational Per-Cover
// Revenue (Total) figure — added 2026-08-13 once Toast Configuration API
// scope unblocked resolving table.guid to a real dining area (see
// server/utils/toast-table-map.ts, daily_toast_area_metrics in
// schema.sql). "This month" is capped at the latest date
// daily_toast_area_metrics actually has data for, not today's calendar
// date — mirrors capacity.get.ts's own asOfDate pattern, since Toast sync
// freshness can lag a day or two behind the wall clock. Open nights only, without buyouts, events or
// holidays (2026-12-23): the rule in server/utils/capacity-actuals.ts.
import { blendForRange } from '../../utils/capacity-actuals'

function monthRange(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, '0')}-01`
  const nextMonth = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 }
  const end = new Date(Date.UTC(nextMonth.y, nextMonth.m - 1, 1) - 86400000).toISOString().slice(0, 10)
  return { start, end }
}

export default defineEventHandler(() => {
  const db = useDb()

  const { date: asOfDate } = db.prepare('SELECT MAX(date) AS date FROM daily_toast_area_metrics').get() as { date: string | null }
  const areas = db.prepare('SELECT id, name FROM capacity_areas ORDER BY id').all() as { id: number; name: string }[]

  if (!asOfDate) {
    return { asOfDate: null, thisMonth: null, lastMonth: null }
  }

  const [asOfYear, asOfMonthNum] = asOfDate.split('-').map(Number)
  const thisMonthRange = monthRange(asOfYear, asOfMonthNum)
  const lastMonthDate = new Date(Date.UTC(asOfYear, asOfMonthNum - 2, 1))
  const lastMonthRange = monthRange(lastMonthDate.getUTCFullYear(), lastMonthDate.getUTCMonth() + 1)

  // The same nights as the automatic spend per guest (blendForRange), so the two columns agree.
  const sumForRange = (start: string, end: string) => blendForRange(db, start, end > asOfDate ? asOfDate : end).perArea

  const thisMonth = { ...thisMonthRange, cappedAt: thisMonthRange.end > asOfDate ? asOfDate : thisMonthRange.end, perArea: sumForRange(thisMonthRange.start, thisMonthRange.end) }
  const lastMonth = { ...lastMonthRange, cappedAt: lastMonthRange.end > asOfDate ? asOfDate : lastMonthRange.end, perArea: sumForRange(lastMonthRange.start, lastMonthRange.end) }

  return {
    asOfDate,
    thisMonth,
    lastMonth
  }
})
