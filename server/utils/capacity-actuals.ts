// Real per-area per-cover revenue over a date range. Used by the automatic
// capacity forecast (server/utils/capacity-forecast.ts) for each area's spend
// per guest.
import type Database from 'better-sqlite3'
import { areaOpenChecker, REGULAR_NIGHT_SQL, type RegularNightArea } from './regular-nights'

type Db = Database.Database

export type AreaBlendRow = {
  areaId: number
  covers: number
  revenue: number
  perCover: number | null
  perCoverFood: number | null
  perCoverBeverage: number | null
}

export type AreaBlend = {
  perArea: AreaBlendRow[]
  foodBeveragePct: { food: number; beverage: number } | null
}

// Total revenue over total covers across the whole range, not an average of
// per-month ratios (averaging two ratios isn't the combined ratio once
// covers differ month to month). foodRevenue/beverageRevenue are only
// non-null for Chef's Counter (see toast-metrics-sync.ts's
// CHEFS_COUNTER_FOOD_PRICE_PER_COVER); every other area is split using the
// restaurant-wide real Food/Beverage revenue mix over the same range, a
// known simplification since QBO has no per-area revenue signal.
// Regular nights only (2026-12-11): buyouts, events, off-site nights and holidays are left out, so a
// buyout's tab can't lift an area's spend per guest (regular-nights.ts).
// Only nights the area was open (2026-12-23), as on Covers & Spend: guests seated at Chef's Counter on a
// Sunday or its closed weekday have drinks but no prix fixe, which pulled its spend per guest down.
export function blendForRange(db: Db, start: string, end: string): AreaBlend {
  const areas = db.prepare('SELECT id, name, capacity_nov_apr, capacity_may_oct, closed_dows, closed_from FROM capacity_areas ORDER BY id')
    .all() as RegularNightArea[]
  const areaOpen = areaOpenChecker(db, start, end)
  const nights = db.prepare(`
    SELECT date, area_id AS areaId, covers, revenue, food_revenue AS foodRevenue, beverage_revenue AS beverageRevenue
    FROM daily_toast_area_metrics
    WHERE date BETWEEN ? AND ? AND ${REGULAR_NIGHT_SQL}
  `).all(start, end) as { date: string; areaId: number; covers: number; revenue: number; foodRevenue: number | null; beverageRevenue: number | null }[]

  const perArea = areas.map((a) => {
    const open = nights.filter(n => n.areaId === a.id && areaOpen(a, n.date))
    const covers = open.reduce((t, n) => t + n.covers, 0)
    const revenue = open.reduce((t, n) => t + n.revenue, 0)
    // Food/beverage are only stored for Chef's Counter; null (not 0) when an area has none.
    const split = open.filter(n => n.foodRevenue != null && n.beverageRevenue != null)
    const hasRealSplit = split.length > 0
    return {
      areaId: a.id,
      covers,
      revenue,
      perCover: covers > 0 ? revenue / covers : null,
      perCoverFood: hasRealSplit && covers > 0 ? split.reduce((t, n) => t + n.foodRevenue!, 0) / covers : null,
      perCoverBeverage: hasRealSplit && covers > 0 ? split.reduce((t, n) => t + n.beverageRevenue!, 0) / covers : null
    }
  })

  const mixRows = db.prepare(`
    SELECT a.subcategory AS subcategory, COALESCE(SUM(dli.amount), 0) AS total
    FROM accounts a
    JOIN daily_line_items dli ON dli.account_id = a.id AND dli.date BETWEEN ? AND ?
    WHERE a.category = 'revenue' AND a.subcategory IN ('Food', 'Beverage')
    GROUP BY a.subcategory
  `).all(start, end) as { subcategory: string; total: number }[]
  const foodTotal = mixRows.find(r => r.subcategory === 'Food')?.total ?? 0
  const beverageTotal = mixRows.find(r => r.subcategory === 'Beverage')?.total ?? 0
  const mixSum = foodTotal + beverageTotal
  const foodBeveragePct = mixSum > 0 ? { food: foodTotal / mixSum, beverage: beverageTotal / mixSum } : null

  return { perArea, foodBeveragePct }
}
