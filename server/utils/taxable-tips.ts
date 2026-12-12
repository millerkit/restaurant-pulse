// Tips reported through payroll, as a share of dine-in sales (2026-12-12, Kit). Payroll taxes
// Medicare, Social Security, FUTA, SUTA and PFML on wages plus reported tips, and tips move with
// sales, so the Staffing Plan budgets them as this share x each month's budgeted dine-in sales
// instead of one typed $/week. The share follows the trailing actuals unless Kit types one
// (labor_tax_rates.taxable_tips_pct, pinned).
//
// Measured from QBO, not Toast: Medicare tax ÷ 1.45% is everything payroll taxed (wages + all
// reported tips, cash included), less the wages on the labor lines. Toast's card tips alone run
// about a third lower (they miss declared cash tips).
import type Database from 'better-sqlite3'
import { BEVERAGE_SALES, FOOD_SALES } from './budget-forecast'
import { nonLeafAccountIds } from './accounts'

type Db = Database.Database

const MEDICARE_RATE = 0.0145
const DINE_IN_SALES = [FOOD_SALES, ...BEVERAGE_SALES]

// "Wage-subject" labor lines: every labor account except Employee Benefits (6060) and Payroll
// Taxes (6080) and their children. Same definition as the Staffing Plan's trailing hints.
const WAGE_ACCOUNT_IDS_SQL = `(
  SELECT a.id FROM accounts a
  WHERE a.category = 'labor'
    AND a.id NOT IN (
      SELECT id FROM accounts WHERE account_number IN ('6060', '6080')
      UNION
      SELECT id FROM accounts WHERE parent_account_id IN (SELECT id FROM accounts WHERE account_number IN ('6060', '6080'))
    )
)`

function currentMonthLocal(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  return `${parts.find(p => p.type === 'year')!.value}-${parts.find(p => p.type === 'month')!.value}`
}

// The most recent closed months with any labor actuals (newest first): the Staffing Plan's
// shared trailing window.
export function trailingLaborMonths(db: Db, count = 3): string[] {
  return (db.prepare(`
    SELECT DISTINCT strftime('%Y-%m', dli.date) AS ym
    FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.category = 'labor' AND strftime('%Y-%m', dli.date) < ?
    ORDER BY ym DESC LIMIT ?
  `).all(currentMonthLocal(), count) as { ym: string }[]).map(r => r.ym)
}

export type TipsActual = { pct: number, tips: number, sales: number, months: string[] }

// Reported tips ÷ dine-in sales over the window. Null when there's nothing to measure.
export function trailingTipsPct(db: Db, months: string[] = trailingLaborMonths(db)): TipsActual | null {
  if (months.length === 0) return null
  const ph = months.map(() => '?').join(',')
  const wages = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS t FROM daily_line_items
    WHERE account_id IN ${WAGE_ACCOUNT_IDS_SQL} AND strftime('%Y-%m', date) IN (${ph})
  `).get(...months) as { t: number }).t
  const medicare = (db.prepare(`
    SELECT COALESCE(SUM(dli.amount), 0) AS t FROM daily_line_items dli
    JOIN labor_position_settings lps ON lps.account_id = dli.account_id AND lps.pay_type = 'tax' AND lps.tax_key = 'medicare'
    WHERE strftime('%Y-%m', dli.date) IN (${ph})
  `).get(...months) as { t: number }).t
  const sales = (db.prepare(`
    SELECT COALESCE(SUM(dli.amount), 0) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.account_number IN (${DINE_IN_SALES.map(() => '?').join(',')}) AND strftime('%Y-%m', dli.date) IN (${ph})
  `).get(...DINE_IN_SALES, ...months) as { t: number }).t
  if (medicare <= 0 || sales <= 0) return null
  const tips = Math.max(0, medicare / MEDICARE_RATE - wages)
  return { pct: tips / sales, tips, sales, months: [...months].sort() }
}

// Budgeted dine-in sales (4010 + 4022-4028, leaf rows) per month of a year; index 0 = January.
export function budgetDineInSales(db: Db, year: number): number[] {
  const nonLeaf = nonLeafAccountIds(db)
  const rows = db.prepare(`
    SELECT bt.month, bt.account_id AS accountId, bt.amount FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE bt.year = ? AND a.account_number IN (${DINE_IN_SALES.map(() => '?').join(',')})
  `).all(year, ...DINE_IN_SALES) as { month: number, accountId: number, amount: number }[]
  const out = Array(12).fill(0) as number[]
  for (const r of rows) if (!nonLeaf.has(r.accountId) && r.month >= 1 && r.month <= 12) out[r.month - 1]! += r.amount || 0
  return out
}
