// Tips reported through payroll, as a share of dine-in + event sales (2026-12-12, Kit). Payroll taxes
// Medicare, Social Security, FUTA, SUTA and PFML on wages plus reported tips, and tips move with
// sales, so the Staffing Plan budgets them as this share x each month's budgeted dine-in sales
// instead of one typed $/week. The share follows the trailing actuals unless Kit types one
// (labor_tax_rates.taxable_tips_pct, pinned).
//
// Measured from QBO, not Toast: Medicare tax ÷ 1.45% is everything payroll taxed (wages + all
// reported tips, cash and gratuities included), less the wages on the labor lines. That is card tips
// (~15% of Toast sales), Chef's Counter's built-in gratuity and large-party auto-gratuities; it matched
// Toast's own tips + gratuities for July 2026 within 2%.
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

export type TipsActual = { pct: number, tips: number, sales: number, paychecks: number, from: string, to: string }

const TIPS_WINDOW_PAYCHECKS = 13
const iso = (d: Date) => d.toISOString().slice(0, 10)

// Reported tips ÷ the sales they were earned on, paycheck by paycheck (2026-12-12, Kit thought 24.5%
// looked high; it was): each of the last 13 paychecks pays out the tips of the Mon-Sun week before
// the payday's week, so its tips are compared with that week's dine-in + event (41xx) sales.
// Calendar months mismatched the two (a five-paycheck month against four and a half weeks of sales)
// and left event gratuities without their event sales. Catering (42xx) is left out: its staff are
// paid through Catering Profit Share, a wage line, and catering weeks show no extra tips.
export function trailingTipsPct(db: Db): TipsActual | null {
  const paydays = db.prepare(`
    SELECT dli.date AS d, SUM(dli.amount) AS medicare FROM daily_line_items dli
    JOIN labor_position_settings lps ON lps.account_id = dli.account_id AND lps.pay_type = 'tax' AND lps.tax_key = 'medicare'
    GROUP BY dli.date HAVING medicare > 100 ORDER BY dli.date DESC LIMIT ?
  `).all(TIPS_WINDOW_PAYCHECKS) as { d: string, medicare: number }[]
  if (paydays.length === 0) return null
  const wagesOn = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS t FROM daily_line_items WHERE account_id IN ${WAGE_ACCOUNT_IDS_SQL} AND date = ?`)
  const salesBetween = db.prepare(`
    SELECT COALESCE(SUM(dli.amount), 0) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE (a.account_number IN (${DINE_IN_SALES.map(() => '?').join(',')}) OR a.account_number LIKE '41%') AND dli.date BETWEEN ? AND ?
  `)
  let tips = 0
  let sales = 0
  let from = ''
  for (const p of paydays) {
    const d = new Date(`${p.d}T12:00:00Z`)
    const mon = new Date(d)
    mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7)
    const sun = new Date(mon)
    sun.setUTCDate(mon.getUTCDate() + 6)
    tips += Math.max(0, p.medicare / MEDICARE_RATE - (wagesOn.get(p.d) as { t: number }).t)
    sales += (salesBetween.get(...DINE_IN_SALES, iso(mon), iso(sun)) as { t: number }).t
    from = p.d
  }
  if (sales <= 0) return null
  return { pct: tips / sales, tips, sales, paychecks: paydays.length, from, to: paydays[0]!.d }
}

// Budgeted dine-in + event sales (4010, 4022-4028 and 41xx, leaf rows) per month of a year; index 0 =
// January. The same sales trailingTipsPct measures against.
export function budgetDineInSales(db: Db, year: number): number[] {
  const nonLeaf = nonLeafAccountIds(db)
  const rows = db.prepare(`
    SELECT bt.month, bt.account_id AS accountId, bt.amount FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE bt.year = ? AND (a.account_number IN (${DINE_IN_SALES.map(() => '?').join(',')}) OR a.account_number LIKE '41%')
  `).all(year, ...DINE_IN_SALES) as { month: number, accountId: number, amount: number }[]
  const out = Array(12).fill(0) as number[]
  for (const r of rows) if (!nonLeaf.has(r.accountId) && r.month >= 1 && r.month <= 12) out[r.month - 1]! += r.amount || 0
  return out
}
