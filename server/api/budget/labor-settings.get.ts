// Everything the Labor tab (app/pages/budget/labor.vue) needs in one fetch: every
// labor_position_settings-managed account, its labor_position_slots rows, the current
// labor_tax_rates (or null if never saved — the seed script normally sets a starting
// suggestion, see scripts/seed-labor-position-settings.mjs), and trailing-actual hints
// (including BOH/FOH OT, which used to have its own separate 6-month-window computation
// here — aligned 2026-09 to the same shared window as every other account's hint,
// after the user noticed the mismatch: OT's own account rows are already covered by
// trailingActualsByAccount below since they carry a labor_position_settings row like any
// other managed account, so a second, differently-windowed mechanism was redundant, not
// additive). Widened from 2 to 3 months 2026-09 at the user's request, when the same
// window became the basis for the summary cards' trailing-average comparison row (see
// labor.vue) — 3 months smooths a bit more sampling noise than 2 without going stale.
// See schema.sql's labor_position_settings comment for the overall design.
// Step 4 (2026-11-12): the account/slot loader moved to server/utils/labor-accounts.ts (shared with
// the automatic labor forecast), and each slot / OT account now also carries its Toast mapping, pin
// and automatic hours. unplannedHours and coversRatioByMonth feed the page's new panels.
import { ensureForecastsFresh, restaurantToday } from '../../utils/capacity-forecast'
import { loadLaborAccounts, loadLaborTaxRates } from '../../utils/labor-accounts'
import { AUTO_HOURS_WINDOW_WEEKS, computeAutoHours } from '../../utils/labor-hours'
import { coversRatios } from '../../utils/labor-forecast'
import { countPaydays } from '#shared/utils/labor-model'
import { budgetDineInSales, trailingLaborMonths, trailingTipsPct } from '../../utils/taxable-tips'

// Paychecks between two posting dates (holiday paydays included), from the shared payroll
// model. Dates are parsed from explicit y/m/d components, not a raw string, to avoid
// UTC-parse timezone drift.
function isoToLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
function countPaydaysBetween(startIso: string, endIso: string): number {
  return countPaydays(isoToLocalDate(startIso), isoToLocalDate(endIso))
}

// Trailing 3-month reference data for wage roles (hourly), overtime (BOH/FOH OT), flat
// accounts (Other Labor, Employee Benefits), and the tax accounts — added at the user's
// request to help set more
// accurate hours/amounts/rates than guessing. A single shared window (the 3 most recent
// months with any real labor activity at all), not each account picking its own — keeps
// the "trailing Jul-Sep avg" label meaningful across every account it's shown next to,
// rather than silently comparing different months account to account.
//
// For hourly accounts this returns the raw trailing $ actual only — converting that into
// "implied hours" needs an hourly rate, and the only rate that means anything is whatever
// the user has currently typed into this account's own slots (their live, unsaved draft),
// which this server route has no visibility into. That conversion happens client-side
// instead (see accountAvgRate/impliedWeeklyHours in labor.vue).
// Closed months only (the in-progress month would skew the average): see trailingLaborMonths.
function trailingWindowMonths(db: ReturnType<typeof useDb>, count = 3): string[] {
  return trailingLaborMonths(db, count)
}

// avgMonthlyDollars backs the flat accounts' (Other Labor/Benefits) "$/mo" hint directly.
// weeklyAvg backs the hourly roles' and OT's "hrs/wk" hints instead — a real Friday-count
// technique (per-account MIN/MAX date within the window, divided by the real number of
// Fridays between them) rather than a flat /4.33-weeks-per-month guess, consistent with
// the rest of this app treating payroll as a real weekly Friday lump, not a smoothed
// monthly average.
function trailingActualsByAccount(db: ReturnType<typeof useDb>, months: string[]): Record<number, { avgMonthlyDollars: number, weeklyAvg: number | null }> {
  if (months.length === 0) return {}
  const placeholders = months.map(() => '?').join(',')
  const rows = db.prepare(`
    SELECT dli.account_id AS accountId, SUM(dli.amount) AS total, MIN(dli.date) AS minDate, MAX(dli.date) AS maxDate
    FROM daily_line_items dli
    JOIN labor_position_settings lps ON lps.account_id = dli.account_id
    WHERE strftime('%Y-%m', dli.date) IN (${placeholders})
    GROUP BY dli.account_id
  `).all(...months) as { accountId: number, total: number, minDate: string, maxDate: string }[]
  const result: Record<number, { avgMonthlyDollars: number, weeklyAvg: number | null }> = {}
  for (const r of rows) {
    const fridays = countPaydaysBetween(r.minDate, r.maxDate)
    result[r.accountId] = { avgMonthlyDollars: r.total / months.length, weeklyAvg: fridays > 0 ? r.total / fridays : null }
  }
  return result
}

// Same "wage-subject" definition used everywhere else (every hourly/salary/overtime/flat
// labor account except Employee Benefits and Payroll Taxes themselves) — mirrors
// scripts/seed-labor-position-settings.mjs's impliedRate() helper, duplicated rather than
// shared since that script runs under plain Node, not this Nitro server context.
function trailingTaxRates(db: ReturnType<typeof useDb>, months: string[]): Record<string, number | null> {
  const empty = { medicare: null, social_security: null, futa: null, suta_ma: null, pfml_ma: null }
  if (months.length === 0) return empty
  const placeholders = months.map(() => '?').join(',')
  const wageSubjectTotal = (db.prepare(`
    SELECT COALESCE(SUM(dli.amount), 0) AS total
    FROM daily_line_items dli
    WHERE dli.account_id IN (
      SELECT a.id FROM accounts a
      WHERE a.category = 'labor'
        AND a.id NOT IN (
          SELECT id FROM accounts WHERE account_number IN ('6060', '6080')
          UNION
          SELECT id FROM accounts WHERE parent_account_id IN (SELECT id FROM accounts WHERE account_number IN ('6060', '6080'))
        )
    )
    AND strftime('%Y-%m', dli.date) IN (${placeholders})
  `).get(...months) as { total: number }).total
  if (wageSubjectTotal <= 0) return empty
  const taxTotals = db.prepare(`
    SELECT lps.tax_key AS taxKey, SUM(dli.amount) AS total
    FROM daily_line_items dli
    JOIN labor_position_settings lps ON lps.account_id = dli.account_id AND lps.pay_type = 'tax'
    WHERE strftime('%Y-%m', dli.date) IN (${placeholders})
    GROUP BY lps.tax_key
  `).all(...months) as { taxKey: string, total: number }[]
  const result: Record<string, number | null> = { ...empty }
  for (const r of taxTotals) result[r.taxKey] = r.total / wageSubjectTotal
  return result
}

// FUTA and SUTA are now modeled at their statutory rates up to each person's yearly cap, so the
// useful hint is the rate on the year's first paychecks, before anyone reaches a cap: each tax ÷
// the Medicare base (wages + tips) on paychecks dated Jan 1-21 of the latest year that has them.
function januaryTaxRates(db: ReturnType<typeof useDb>): { year: number, futa: number | null, suta_ma: number | null } | null {
  const row = db.prepare(`
    SELECT strftime('%Y', dli.date) AS y,
      SUM(CASE WHEN lps.tax_key = 'medicare' THEN dli.amount ELSE 0 END) AS medicare,
      SUM(CASE WHEN lps.tax_key = 'futa' THEN dli.amount ELSE 0 END) AS futa,
      SUM(CASE WHEN lps.tax_key = 'suta_ma' THEN dli.amount ELSE 0 END) AS suta
    FROM daily_line_items dli
    JOIN labor_position_settings lps ON lps.account_id = dli.account_id AND lps.pay_type = 'tax'
    WHERE strftime('%m-%d', dli.date) BETWEEN '01-01' AND '01-21'
    GROUP BY y HAVING medicare > 0 ORDER BY y DESC LIMIT 1
  `).get() as { y: string, medicare: number, futa: number, suta: number } | undefined
  if (!row) return null
  const base = row.medicare / 0.0145
  return { year: Number(row.y), futa: row.futa > 0 ? row.futa / base : null, suta_ma: row.suta > 0 ? row.suta / base : null }
}

export default defineEventHandler((event) => {
  const db = useDb()
  const tz = useRuntimeConfig().qbo?.syncTimeZone
  // Keeps the automatic hours and covers ratios current when the page loads (local dev's nightly
  // sync never runs), at most once a day or when newer Toast data has arrived.
  ensureForecastsFresh(db, tz)

  // ?year= prices each person at the pay in force that budget year (default: this year).
  const reqYear = Number(getQuery(event).year)
  const year = Number.isInteger(reqYear) && reqYear > 2000 ? reqYear : Number(restaurantToday(tz).slice(0, 4))
  const accounts = loadLaborAccounts(db, year)
  const taxRow = loadLaborTaxRates(db)

  const trailingMonths = trailingWindowMonths(db)
  // A second, longer window (6 months) for the flat Other Labor accounts, added 2026-10 at
  // the user's request: Additional Pay, Employee Bonus and Catering Profit Share are lumpy
  // (a quarterly bonus, a catering payout) so a 3-month average swings too much to budget from.
  // Months with $0 count toward the average (total / months in the window), same as the 3-month one.
  const trailingMonths6 = trailingWindowMonths(db, 6)

  const today = restaurantToday(tz)
  const auto = computeAutoHours(db)
  const ratios = coversRatios(db, today, auto ? auto.coversPerNight : undefined)

  return {
    accounts,
    taxRates: taxRow,
    trailingWindow: { months: trailingMonths },
    trailingActuals: trailingActualsByAccount(db, trailingMonths),
    trailingWindow6: { months: trailingMonths6 },
    trailingActuals6: trailingActualsByAccount(db, trailingMonths6),
    trailingTaxRates: trailingTaxRates(db, trailingMonths),
    // Tips reported through payroll: the trailing share of dine-in sales (null = no data) and the
    // year's budgeted dine-in sales it multiplies (index 0 = January).
    januaryTaxRates: januaryTaxRates(db),
    tipsActual: trailingTipsPct(db, trailingMonths),
    dineInBudget: budgetDineInSales(db, year),
    // Automatic hours window (null = not enough usable Toast weeks yet).
    hoursWindow: auto ? { weeks: auto.window.weeks, skipped: auto.window.skipped, requestedWeeks: AUTO_HOURS_WINDOW_WEEKS, coversPerNight: auto.coversPerNight } : null,
    unplannedHours: auto ? Object.fromEntries(auto.unplanned) : {},
    coversRatioByMonth: Object.fromEntries(ratios)
  }
})
