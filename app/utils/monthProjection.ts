// The one month-end projection for the in-progress month, used by BOTH Budget (edit.vue) and
// Budget Check (index.vue) so the two pages can't show different "Projected" figures (they did
// until 2026-12-11: Budget Check straight-lined every category, which put labor $58K under
// Budget's number because only 1 of 5 Friday paychecks had posted).
//
// Rules, per leaf account (rules set by Kit 2026-10-24):
//   - revenue: core dine-in = actual + its share of the night-by-night remaining total
//     (revenueProjection.ts); event / catering / retail = own budget floored at actual.
//   - 'steady' (food & drink cost, Toast Fees 6220): actual ÷ share of the month
//     that has synced (operating days, weighted by each weekday's real revenue share).
//     Toast Fees (Kit, 2026-12-18) instead = actual + this month's fee % × (dine-in synced
//     but whose fees haven't posted yet + the night-by-night remaining dine-in, which reads
//     OpenTable bookings), whenever that projection is usable (projectToastFees).
//     Stripe Fees (6210) are 'lump' since 2026-12-18: they post in monthly lumps (Nov 1
//     $1,392, Nov 30 $619) and Chef's Counter left Stripe in November, so straight-lining
//     the small daily charges understated them.
//   - 'payroll' (labor except the lump accounts): actual ÷ (Friday paychecks posted ÷ Fridays).
//     A salaried line (salarySlots, Kit 2026-12-12) is instead actual + each paycheck still to
//     come at the salary in force (from a person's first paycheck date): an odd check (a partial
//     first week, a late or miscoded one) then moves the month by its own amount, not x5. A role
//     with no salary set in the Staffing Plan keeps the paycheck-fraction rule.
//   - Too early to scale (Kit, 2027-01-01): a 'steady' or 'payroll' line uses the larger of actual
//     and budget until there is something to scale: payroll until the month's first paycheck posts,
//     steady until the month has synced, or while the line has no postings and less than
//     EARLY_MONTH_FRACTION of the month is in. Before this they projected $0 on the 1st.
//   - 'lump' (everything else, ICHRA, group plan premiums, other income/expense): the larger of actual and budget, so
//     a real overrun still shows and an unposted bill is assumed to land at budget.
import { countPaydays } from '#shared/utils/labor-model'
import type { BudgetAccount, Category } from '~/composables/useBudgetData'
import { budgetFloor, coreRevenueShares, nightlyProjectionUsable, projectRevenueLeaf, type NightlyProjectionSummary } from '~/utils/revenueProjection'

export const STEADY_OPEX_ACCOUNT_NUMBERS = new Set(['6200', '6220'])
export const TOAST_FEES_ACCOUNT_NUMBER = '6220'

// From /api/budget/actuals-by-account (server/utils/budget-forecast.ts currentMonthToastFees).
export type ToastFeesContext = { rate: number | null, pendingDineIn: number }

// Toast Fees' month-end projection, or null when it can't be made (no rate, or the
// night-by-night projection isn't usable) and the caller falls back to the steady rule.
export function projectToastFees(actual: number, toastFees: ToastFeesContext | null | undefined, nightly: NightlyProjectionSummary | null | undefined): number | null {
  if (!toastFees || toastFees.rate == null || !nightlyProjectionUsable(nightly)) return null
  return actual + toastFees.rate * (toastFees.pendingDineIn + nightly.remainingTotal)
}
// ICHRA and the group plan's premiums (6061, 6062, 6067: one bill a month, which the paycheck rule blew
// up from $7,540 to $9,425 in December 2026) plus one-time or event-driven payments that don't repeat each
// payroll (commission, catering profit share, bonus, PTO, catering waitstaff): scaling these by the
// payroll fraction overstated them (a $5.3K profit share projected as $6.6K).
export const LUMP_LABOR_ACCOUNT_NUMBERS = new Set(['6001', '6061', '6062', '6067', '6068', '6066', '6004', '6006', '6063', '6031'])

export const EARLY_MONTH_FRACTION = 0.25

export type ProjectionRule = 'steady' | 'payroll' | 'lump'
export function projectionRule(acc: Pick<BudgetAccount, 'category' | 'accountNumber'>): ProjectionRule {
  if (acc.category === 'cogs' || acc.category === 'revenue') return 'steady'
  if (acc.category === 'labor') return acc.accountNumber && LUMP_LABOR_ACCOUNT_NUMBERS.has(acc.accountNumber) ? 'lump' : 'payroll'
  if (acc.category === 'opex' && acc.accountNumber && STEADY_OPEX_ACCOUNT_NUMBERS.has(acc.accountNumber)) return 'steady'
  return 'lump'
}

// Closed Mondays (Date#getDay(): 0=Sun...6=Sat).
export function isOperatingDay(date: Date): boolean {
  return date.getDay() !== 1
}

// How far through the month the synced data reaches, for the non-payroll projection. Counts
// operating days (Tue-Sun) only through the last day with synced data (today's sales aren't in
// yet) and, when weekday weights are available, weights each night by its normal share of a
// week's revenue (Thu-Sat carry far more than Tue-Wed). Equal weights without them, and today
// when nothing has synced.
export function operatingFractionForMonth(year: number, month: number, latestSynced: string | null, weights: Record<number, number> | null): number {
  const monthStart = new Date(year, month - 1, 1)
  const monthEnd = new Date(year, month, 0)
  let through = new Date()
  if (latestSynced) {
    const [y, m, d] = latestSynced.split('-').map(Number) as [number, number, number]
    through = new Date(y, m - 1, d)
  }
  const weightOf = (date: Date) => (isOperatingDay(date) ? (weights ? (weights[date.getDay()] ?? 0) : 1) : 0)
  let total = 0
  let elapsed = 0
  for (const d = new Date(monthStart); d <= monthEnd; d.setDate(d.getDate() + 1)) {
    const w = weightOf(d)
    total += w
    if (d <= through) elapsed += w
  }
  return total === 0 ? 0 : elapsed / total
}

// Friday paychecks posted (on or before the latest labor posting) ÷ Fridays in the month.
// null when no labor has synced or the first paycheck hasn't landed (nothing to extrapolate).
export function laborPayrollFractionFor(year: number, month: number, latestLaborDate: string | null): number | null {
  if (!latestLaborDate) return null
  const monthStart = new Date(year, month - 1, 1)
  const monthEnd = new Date(year, month, 0)
  const total = countPaydays(monthStart, monthEnd)
  if (total === 0) return null
  const [ly, lm, ld] = latestLaborDate.split('-').map(Number) as [number, number, number]
  const posted = countPaydays(monthStart, new Date(ly, lm - 1, ld))
  return posted < 1 ? null : posted / total
}

export type MonthProjectionContext = {
  year: number
  month: number
  actualOf: (accountId: number) => number
  latestSynced: string | null
  laborLatestDate: string | null
  weekdayWeights: Record<number, number> | null
  nightly: NightlyProjectionSummary | null | undefined
  toastFees?: ToastFeesContext | null
}

export type MonthProjection = {
  byAccount: Map<number, number>
  totals: Record<Category, number>
}

// Projects every leaf account of the in-progress month and sums them by category. Parent
// accounts are never counted (budget entry is leaf-only), matching the Budget page's tree.
// Paychecks from the day after the latest labor posting (or `from`, if later) through month end.
export function remainingPaydays(year: number, month: number, latestLaborDate: string | null, from: string | null): number {
  const monthStart = new Date(year, month - 1, 1)
  const monthEnd = new Date(year, month, 0)
  const toDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number) as [number, number, number]; return new Date(y, m - 1, d) }
  let start = monthStart
  if (latestLaborDate) {
    const next = toDate(latestLaborDate)
    next.setDate(next.getDate() + 1)
    if (next > start) start = next
  }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from) && toDate(from) > start) start = toDate(from)
  return start > monthEnd ? 0 : countPaydays(start, monthEnd)
}

export function projectCurrentMonth(
  accounts: Pick<BudgetAccount, 'accountId' | 'accountNumber' | 'parentAccountId' | 'category' | 'amount' | 'salarySlots'>[],
  ctx: MonthProjectionContext
): MonthProjection {
  const parentIds = new Set(accounts.map(a => a.parentAccountId).filter((id): id is number => id !== null))
  const leaves = accounts.filter(a => !parentIds.has(a.accountId))
  const budgetById = new Map(leaves.map(l => [l.accountId, l.amount ?? 0]))
  const shares = coreRevenueShares(leaves.filter(l => l.category === 'revenue'), ctx.actualOf, id => budgetById.get(id) ?? 0)
  const operatingFraction = operatingFractionForMonth(ctx.year, ctx.month, ctx.latestSynced, ctx.weekdayWeights)
  const payrollFraction = laborPayrollFractionFor(ctx.year, ctx.month, ctx.laborLatestDate)
  const scale = (actual: number, fraction: number) => (fraction > 0 ? actual / fraction : actual)

  const byAccount = new Map<number, number>()
  const totals: Record<Category, number> = { revenue: 0, cogs: 0, labor: 0, opex: 0, other_income: 0, other_expense: 0 }
  for (const acc of leaves) {
    const budget = budgetById.get(acc.accountId) ?? 0
    const actual = ctx.actualOf(acc.accountId)
    let projected: number
    if (acc.category === 'revenue') {
      projected = projectRevenueLeaf({
        accountNumber: acc.accountNumber,
        actual,
        budget,
        share: shares.get(acc.accountId),
        nightly: ctx.nightly,
        straightLine: a => scale(a, operatingFraction)
      })
    } else if (projectionRule(acc) === 'lump') {
      projected = budgetFloor(actual, budget)
    } else if (acc.accountNumber === TOAST_FEES_ACCOUNT_NUMBER && projectToastFees(actual, ctx.toastFees, ctx.nightly) !== null) {
      projected = projectToastFees(actual, ctx.toastFees, ctx.nightly)!
    } else if (acc.category === 'labor' && acc.salarySlots?.some(slot => slot.weekly > 0)) {
      projected = actual + acc.salarySlots.reduce((s, slot) => s + slot.weekly * remainingPaydays(ctx.year, ctx.month, ctx.laborLatestDate, slot.from), 0)
    } else if (acc.category === 'labor') {
      projected = payrollFraction !== null ? scale(actual, payrollFraction) : budgetFloor(actual, budget)
    } else {
      const tooEarly = ctx.latestSynced === null || (actual === 0 && operatingFraction < EARLY_MONTH_FRACTION)
      projected = tooEarly ? budgetFloor(actual, budget) : scale(actual, operatingFraction)
    }
    byAccount.set(acc.accountId, projected)
    totals[acc.category] += projected
  }
  return { byAccount, totals }
}
