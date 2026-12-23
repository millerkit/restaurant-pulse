// Data for the Revenue Modeling page (app/pages/revenue-modeling.vue): a
// what-if tool — given real trailing per-area covers/spend (the same real
// daily_toast_area_metrics data the Edit Capacity page's "Actual" columns
// and "Set from Actuals" button already draw from — see
// server/api/capacity/area-actuals.get.ts), what happens to annual labor %
// of revenue and profit margin if covers and/or per-cover spend change by
// some hypothetical amount, per area?
//
// This route only supplies the real inputs the client-side simulation
// needs — it doesn't do the simulation math itself:
//   - Per-area trailing-3-month covers/revenue (extending area-actuals.
//     get.ts's existing "trailing two month" blend by one more month, at
//     this page's own request for a 3-month window).
//   - The real annual count of operating nights (Tue-Sun minus holiday
//     closures — the same definition capacity.get.ts's dayByDaySum uses,
//     generalized here to a full calendar year rather than an arbitrary
//     date range, since this page needs one annualization multiplier).
//   - The real fixed/variable cost splits for labor and opex, needed to
//     scale each cost correctly as simulated revenue moves.
// The simulation itself (applying the user's typed Covers Δ%/Spend Δ% per
// area, then annualizing) lives client-side in revenue-modeling.vue,
// alongside the existing useBudgetYear()/useActualsYear() composables and
// hybridYearTotalsPastActual() — the same real current-year revenue/COGS/labor/opex
// figures the Labor tab and Budget Pace already treat as canonical (see
// CLAUDE.md's 2026-09-22 Labor tab fix) — rather than this route deriving
// its own separate notion of "this year's revenue."
//
// Buyout events (added 2026-09-24, after the user asked to model buyouts on
// this page too — see CLAUDE.md's "Urban Hearth catering buyout budget
// review" session, which built the Revenue tab's persisted, per-month
// buyout planner this reuses): the same real buyout_rates and weekday
// normal-night targets (server/utils/buyout-rates.ts) that back that
// planner, but consumed here as a per-weekday *annual* count instead of a
// monthly one, since this whole page already thinks in annualized terms.
// Unlike the Revenue tab, this page's buyout counts are never persisted —
// they're scratch what-if state, reset the same way the per-area covers/
// spend deltas already are, not a real plan written to budget_targets.
//
// Fixed vs. variable shares are both computed over the same "since the
// location move" window nightly-margin.get.ts/weekly-targets.ts already use
// (NEW_LOCATION_START through asOfDate) — the only stretch of real data at
// this restaurant's current scale/location, so blending in the old,
// smaller location's cost structure would distort the ratio. That *ratio*
// (not a dollar figure) is applied client-side to the current year's hybrid
// (actual-where-elapsed, budget-otherwise) annual dollar total — the same
// "derive a rate from a trailing window, apply it to an annual baseline"
// pattern the Historical tab's "Set by History"/dataAnnualFillPct already
// established.
//
// Labor's variable share is hourly wages only (BOH/FOH Wages subcategories
// — the same split nightly-margin.get.ts uses for its own hourly-labor-rate
// estimate): Management Salaries/Employee Benefits/Employer Payroll Taxes
// are paid whether covers go up or not, so they're the fixed share here.
// Opex's variable share is accounts.cost_behavior='variable' (the same
// fixed/variable split the Opex Drill-Down/Overspending section already
// use) — Occupancy/Insurance/Interest etc. don't move with revenue, while
// marketing/repairs/supplies/admin roughly do.

function isOperatingDow(year: number, month: number, day: number): boolean {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== 1
}
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}
function monthRange(year: number, month: number): { start: string, end: string } {
  const mm = String(month).padStart(2, '0')
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String(daysInMonth(year, month)).padStart(2, '0')}` }
}
function monthsBack(year: number, month: number, n: number): { year: number, month: number } {
  let m = month - n
  let y = year
  while (m < 1) { m += 12; y -= 1 }
  return { year: y, month: m }
}
// Real annual count of operating nights for a calendar year — Tue-Sun (the
// standing Monday closure) minus each month's own holiday_closures count.
// Same definition as capacity.get.ts's dayByDaySum/holidayAdjustment,
// generalized here to the whole year rather than an arbitrary date range,
// since this page needs a single annualization multiplier rather than a
// period-by-period one.
function annualOperatingNights(year: number, holidaysByMonth: Map<number, number>): number {
  let nights = 0
  for (let month = 1; month <= 12; month++) {
    let monthNights = 0
    for (let day = 1; day <= daysInMonth(year, month); day++) {
      if (isOperatingDow(year, month, day)) monthNights++
    }
    nights += Math.max(0, monthNights - (holidaysByMonth.get(month) ?? 0))
  }
  return nights
}

type AreaRow = { id: number, name: string }
type AreaTrailing = {
  areaId: number, areaName: string, covers: number, revenue: number, nights: number,
  coversPerNight: number | null, perCover: number | null
}

import { plannedBuyouts } from '../utils/budget-forecast'
import { createCapacityModel } from '../utils/capacity-model'

export default defineEventHandler(() => {
  const db = useDb()

  const areas = db.prepare('SELECT id, name FROM capacity_areas ORDER BY id').all() as AreaRow[]

  // ---- per-area trailing 3-month actuals (this partial month + 2 full months back) ----
  const { date: asOfAreaDate } = db.prepare('SELECT MAX(date) AS date FROM daily_toast_area_metrics').get() as { date: string | null }
  let areaTrailing: AreaTrailing[] = []
  let trailingWindow: { start: string, end: string } | null = null

  if (asOfAreaDate) {
    const [asOfYear, asOfMonthNum] = asOfAreaDate.split('-').map(Number)
    const startMonth = monthsBack(asOfYear, asOfMonthNum, 2)
    trailingWindow = { start: monthRange(startMonth.year, startMonth.month).start, end: asOfAreaDate }
    const rows = db.prepare(`
      SELECT area_id AS areaId, SUM(covers) AS covers, SUM(revenue) AS revenue, COUNT(*) AS nights
      FROM daily_toast_area_metrics
      WHERE date BETWEEN ? AND ? AND ${REGULAR_NIGHT_SQL}
      GROUP BY area_id
    `).all(trailingWindow.start, trailingWindow.end) as { areaId: number, covers: number, revenue: number, nights: number }[]
    const byArea = new Map(rows.map(r => [r.areaId, r]))
    areaTrailing = areas.map((a) => {
      const r = byArea.get(a.id)
      const covers = r?.covers ?? 0
      const revenue = r?.revenue ?? 0
      const nights = r?.nights ?? 0
      return {
        areaId: a.id,
        areaName: a.name,
        covers,
        revenue,
        nights,
        coversPerNight: nights > 0 ? covers / nights : null,
        perCover: covers > 0 ? revenue / covers : null
      }
    })
  }

  // ---- annual operating nights (for annualizing the per-night revenue delta) ----
  const { date: asOfLineItemDate } = db.prepare('SELECT MAX(date) AS date FROM daily_line_items').get() as { date: string | null }
  const modelYear = asOfLineItemDate ? Number(asOfLineItemDate.slice(0, 4)) : (asOfAreaDate ? Number(asOfAreaDate.slice(0, 4)) : new Date().getFullYear())
  // Holidays and non-buyout special nights for the model year aren't normal service nights.
  const operatingNightsPerYear = annualOperatingNights(modelYear, replacedNightsByMonth(db, modelYear))

  // ---- since-the-move fixed/variable cost shares (real daily_line_items) ----
  let laborVariableShare: number | null = null
  let opexVariableShare: number | null = null
  let sinceDate: string | null = null
  if (asOfLineItemDate) {
    sinceDate = NEW_LOCATION_START > asOfLineItemDate ? asOfLineItemDate : NEW_LOCATION_START
    const laborRow = db.prepare(`
      SELECT
        SUM(CASE WHEN a.subcategory IN ('BOH Wages', 'FOH Wages') THEN dli.amount ELSE 0 END) AS variableLabor,
        SUM(dli.amount) AS totalLabor
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.category = 'labor' AND dli.date BETWEEN ? AND ?
    `).get(sinceDate, asOfLineItemDate) as { variableLabor: number | null, totalLabor: number | null }
    if (laborRow.totalLabor) laborVariableShare = (laborRow.variableLabor ?? 0) / laborRow.totalLabor

    const opexRow = db.prepare(`
      SELECT
        SUM(CASE WHEN a.cost_behavior = 'variable' THEN dli.amount ELSE 0 END) AS variableOpex,
        SUM(dli.amount) AS totalOpex
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.category = 'opex' AND dli.date BETWEEN ? AND ?
    `).get(sinceDate, asOfLineItemDate) as { variableOpex: number | null, totalOpex: number | null }
    if (opexRow.totalOpex) opexVariableShare = (opexRow.variableOpex ?? 0) / opexRow.totalOpex
  }

  // ---- buyout weekday rates/targets (see comment above) ----
  const buyoutRates = loadBuyoutRates(db)
  // A buyout replaces the night the Capacity forecast counts (the budget's rule), not the weekly goal's night:
  // each weekday's normal night is its average forecast night over the model year.
  const model = createCapacityModel(db, `${modelYear}-01-01`, `${modelYear}-12-31`)
  const forecastNights = new Map<number, number[]>()
  for (let d = new Date(`${modelYear}-01-01T00:00:00Z`); d.getUTCFullYear() === modelYear; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10)
    if (d.getUTCDay() === 1 || model.replaced.has(iso)) continue
    const list = forecastNights.get(d.getUTCDay()) ?? []
    list.push(model.nightlyExpectedOn(iso).revenue)
    forecastNights.set(d.getUTCDay(), list)
  }
  const buyoutWeekdays = buyoutWeekdaysFor(buyoutRates).map((w) => {
    const list = forecastNights.get(w.dow) ?? []
    return { ...w, dollarTarget: list.length ? list.reduce((t, v) => t + v, 0) / list.length : null }
  })

  // Dated buyouts already on the Sales Plan (special_nights) for modelYear, per weekday: how many,
  // and the revenue they add (price - that date's forecast night). These are already in the
  // automatic budget (currentAnnual.revenue client-side), so they're shown for context only and
  // never added into the simulation's own revenue delta. The client's buyout count input stays a
  // pure delta on top: "how many *more* buyouts than what's already booked."
  const buyoutBookedByDow: Record<number, number> = {}
  const buyoutBookedRevenueByDow: Record<number, number> = {}
  for (let month = 1; month <= 12; month++) {
    for (const buyout of plannedBuyouts(db, modelYear, month)) {
      const dow = new Date(`${buyout.date}T00:00:00Z`).getUTCDay()
      buyoutBookedByDow[dow] = (buyoutBookedByDow[dow] ?? 0) + 1
      buyoutBookedRevenueByDow[dow] = (buyoutBookedRevenueByDow[dow] ?? 0) + buyout.increment
    }
  }

  // ---- ongoing retail context (4300 Retail Sales' leaf accounts) ----
  // Shown beside the "added monthly retail" lines so the user can see what
  // ongoing retail is already expected to make before typing an increase.
  // Both figures read the children of 4300 (never 4300 itself), which avoids
  // the parent-also-carries-its-own-amount double count noted in CLAUDE.md.
  // budget: that month's saved budget_targets for modelYear. trailing: average
  // of the last 3 *closed* months of real daily_line_items before
  // asOfLineItemDate's month (0 for a month with no postings).
  const retailBudgetByMonth: Record<number, number> = {}
  const retailBudgetRows = db.prepare(`
    SELECT bt.month AS month, SUM(bt.amount) AS amount
    FROM budget_targets bt
    JOIN accounts a ON a.id = bt.account_id
    JOIN accounts p ON p.id = a.parent_account_id
    WHERE bt.year = ? AND p.account_number = '4300'
    GROUP BY bt.month
  `).all(modelYear) as { month: number, amount: number }[]
  for (const r of retailBudgetRows) retailBudgetByMonth[r.month] = r.amount

  let retailTrailingMonthly: number | null = null
  if (asOfLineItemDate) {
    const asOfY = Number(asOfLineItemDate.slice(0, 4))
    const asOfM = Number(asOfLineItemDate.slice(5, 7))
    const first = monthsBack(asOfY, asOfM, 3)
    const last = monthsBack(asOfY, asOfM, 1)
    const row = db.prepare(`
      SELECT SUM(dli.amount) AS total
      FROM daily_line_items dli
      JOIN accounts a ON a.id = dli.account_id
      JOIN accounts p ON p.id = a.parent_account_id
      WHERE p.account_number = '4300' AND dli.date BETWEEN ? AND ?
    `).get(monthRange(first.year, first.month).start, monthRange(last.year, last.month).end) as { total: number | null }
    retailTrailingMonthly = (row.total ?? 0) / 3
  }

  return {
    asOfAreaDate,
    trailingWindow,
    areas: areaTrailing,
    modelYear,
    operatingNightsPerYear,
    sinceDate,
    asOfLineItemDate,
    laborVariableShare,
    opexVariableShare,
    buyoutRates,
    buyoutWeekdays,
    buyoutBookedByDow,
    buyoutBookedRevenueByDow,
    retailBudgetByMonth,
    retailTrailingMonthly
  }
})
