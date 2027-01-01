// Shared between the Budget Pace and Edit Budget pages (see CLAUDE.md's
// Budget tab section) — types, sample data, and the year-of-budget-targets
// fetch that both pages need independently.

import { budgetYears, businessDateParts, currentYear, firstOpenMonth, planningYears } from '#shared/utils/business-year'

export type Category = 'revenue' | 'cogs' | 'labor' | 'opex' | 'other_income' | 'other_expense'
export type BudgetAccount = {
  accountId: number
  accountNumber: string | null
  parentAccountId: number | null
  name: string
  category: Category
  subcategory: string | null
  costBehavior: 'fixed' | 'variable' | null
  isOwnerCompensation: number // 0/1 — only meaningful for category='labor', see schema.sql
  // Whether this leaf account has a labor_position_settings row, i.e. it's edited on the
  // Labor tab (app/pages/budget/labor.vue) rather than as a direct dollar figure here —
  // see schema.sql's labor_position_settings comment and the Edit Budget page's
  // laborManaged-gated <input>.
  laborManaged: boolean
  // Priced by the group health plan this year (Benefits Management), not the Staffing Plan.
  benefitsManaged?: boolean
  // In-progress month only: each salaried person's weekly pay and first paycheck date, so the
  // month-end projection adds the paychecks still to come (app/utils/monthProjection.ts).
  salarySlots?: { weekly: number, from: string | null }[]
  amount: number | null
  // Automatic budget lines (server/utils/budget-forecast.ts): the forecast writes this
  // line for a month that hasn't started unless it's pinned; autoAmount is its figure.
  autoManaged?: boolean
  pinned?: boolean
  autoAmount?: number | null
}
export type MonthData = { year: number, month: number, accounts: BudgetAccount[] }

// The current year and the years each page offers come from today's date in New York
// (shared/utils/business-year.ts), never a constant. currentYear() is the default for every
// year-aware helper below.
export { currentYear, budgetYears, planningYears, firstOpenMonth } from '#shared/utils/business-year'

// Which year the Budget/Revenue/Labor tabs are showing. Shared across those tabs and kept
// in a cookie so it survives navigation and reloads. app.vue keys <NuxtPage> on this value,
// so toggling remounts the page and its setup() re-reads the new year — pages can treat the
// year as a constant for the life of the component. A year that's no longer offered reads as
// the current one. The forward-only pages (Staffing Plan, Breakeven, Sales Strategy) read
// planningYear instead: a finished year selected on the Budget page shows there as this year.
export function useBudgetYearSelection() {
  const cookie = useCookie<number | null>('budget-year', { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const normalize = (v: unknown) => (budgetYears().includes(Number(v)) ? Number(v) : currentYear())
  const year = useState<number>('budget-year', () => normalize(cookie.value))
  function setYear(y: number) {
    year.value = normalize(y)
    cookie.value = year.value
  }
  const planningYear = computed(() => (planningYears().includes(year.value) ? year.value : currentYear()))
  return { year, planningYear, setYear }
}
export const CATEGORIES: Category[] = ['revenue', 'cogs', 'labor', 'opex', 'other_income', 'other_expense']
export const CATEGORY_LABEL: Record<Category, string> = { revenue: 'Revenue', cogs: 'Food & Drink Cost', labor: 'Labor', opex: 'Operating Expenses', other_income: 'Other Income', other_expense: 'Other Expense' }
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

// 1-indexed day-of-year (Jan 1 = 1), UTC-based to match the ISO date strings
// (YYYY-MM-DD) daily_line_items/sync data is keyed by.
export function dayOfYear(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1
}

export function daysInYear(year: number): number {
  return (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 366 : 365
}

// Payroll Friday counters live in shared/utils/labor-model.ts (used by the server's labor forecast too).
export { countPaydays, paydaysInMonth } from '#shared/utils/labor-model'

export function categoryTotals(monthlyData: MonthData[], monthNumbers: number[]) {
  const totals: Record<Category, number> = { revenue: 0, cogs: 0, labor: 0, opex: 0, other_income: 0, other_expense: 0 }
  const monthsBudgeted: Record<Category, number> = { revenue: 0, cogs: 0, labor: 0, opex: 0, other_income: 0, other_expense: 0 }
  for (const m of monthNumbers) {
    const data = monthlyData[m - 1]
    if (!data) continue
    const seenThisMonth = new Set<Category>()
    for (const acc of data.accounts) {
      if (acc.amount === null) continue
      totals[acc.category] += acc.amount
      seenThisMonth.add(acc.category)
    }
    seenThisMonth.forEach(cat => monthsBudgeted[cat]++)
  }
  return { totals, monthsBudgeted }
}

// A single month's budgeted total for one category, or null if that
// category has no budget_targets rows at all that month (as opposed to a
// real $0) — the null/0 distinction is what the hybrid helpers below use to
// decide whether to fall back to actuals.
export function monthCategoryBudget(monthData: MonthData | undefined, cat: Category): number | null {
  if (!monthData) return null
  let sum = 0
  let any = false
  for (const acc of monthData.accounts) {
    if (acc.category !== cat || acc.amount === null) continue
    sum += acc.amount
    any = true
  }
  return any ? sum : null
}

// Opex accounts known to post as a lump sum on fixed calendar day(s) each
// month, rather than accruing evenly across it — a flat day-fraction
// "expected to date" overstates spend in the days before these post (they
// haven't hit yet) and, once they have, understates it for the rest of the
// month (nothing more from that account is coming). Per the user's own
// knowledge of the business: 6510 Building Rent is due as one lump at the
// start of the month; 7020 Loan Interest posts in two roughly-equal
// installments today (SBA mid-month, investor/other loans a few days
// later). The other private loans are expected to add a third, month-end
// installment to 7020 once they reach their own regular monthly payment
// schedule — the Cash Flow tab's debt schedule documents this "steady
// state" as starting 2027 (see CLAUDE.md), so that third posting day is
// gated to years after 2026 rather than applied to 2026's actually-observed
// two-payment pattern. A first-pass, hand-set rule — same posture as this
// file's other hardcoded domain constants (e.g. the owner-compensation
// account list) — revisit if real posting dates ever drift.
function opexLumpSumPostingDays(accountNumber: string, monthData: MonthData): number[] | null {
  if (accountNumber === '6510') return [1]
  if (accountNumber === '7020') {
    return monthData.year > 2026 ? [12, 15, daysInMonth(monthData.year, monthData.month)] : [12, 15]
  }
  return null
}

// Expected opex-to-date for the month view, accounting for the lump-sum
// accounts above instead of assuming every dollar of opex accrues evenly
// across the month. Every other opex account (the large majority of the
// category) has no known posting-date pattern, so it still uses the flat
// day fraction — there's nothing finer-grained to go on for those.
export function monthExpectedOpex(monthData: MonthData | undefined, asOfDay: number, totalDaysInMonth: number): number {
  if (!monthData) return 0
  const dayFraction = asOfDay / totalDaysInMonth
  let lumpBudget = 0
  let lumpExpected = 0
  for (const acc of monthData.accounts) {
    if (acc.category !== 'opex' || acc.amount === null || !acc.accountNumber) continue
    const postingDays = opexLumpSumPostingDays(acc.accountNumber, monthData)
    if (!postingDays) continue
    lumpBudget += acc.amount
    const postedCount = postingDays.filter(d => d <= asOfDay).length
    lumpExpected += acc.amount * (postedCount / postingDays.length)
  }
  const totalOpexBudget = monthCategoryBudget(monthData, 'opex') ?? 0
  const smoothBudget = totalOpexBudget - lumpBudget
  return smoothBudget * dayFraction + lumpExpected
}

// Per-category, per-month hybrid target: a month's own budget where one was
// entered (via getMonthCategoryBudget — a callback rather than a plain
// MonthData[] read so the Edit Budget page can substitute its own
// in-progress unsaved draft for whichever month it's currently editing),
// falling back to that month's real actual once the month is fully elapsed
// and was never budgeted at all (e.g. this restaurant's Jan-Jun 2026,
// budgeted only from Jul onward after the move) — never fabricates a
// number for an in-progress or future unbudgeted month. Same reasoning as
// the Dashboard's year revenue pace fix (see CLAUDE.md), generalized to
// all four P&L categories and shared by both budget pages instead of each
// reimplementing it.
export function hybridMonthlyCategoryTargets(
  getMonthCategoryBudget: (month: number, cat: Category) => number | null,
  monthlyActuals: MonthActuals[],
  asOfMonth: number
): Record<Category, (number | null)[]> {
  const result = {} as Record<Category, (number | null)[]>
  for (const cat of CATEGORIES) result[cat] = Array.from({ length: 12 }, () => null)
  for (let m = 1; m <= 12; m++) {
    const actualsData = monthlyActuals[m - 1]
    for (const cat of CATEGORIES) {
      const budgeted = getMonthCategoryBudget(m, cat)
      if (budgeted != null) {
        result[cat][m - 1] = budgeted
      } else if (m < asOfMonth) {
        result[cat][m - 1] = actualsData?.totals[cat] ?? 0
      }
    }
  }
  return result
}

// Hybrid annual total per category — sum of hybridMonthlyCategoryTargets.
// The current month's full budgeted amount counts in full here (not
// prorated) since this represents the whole year's target, same as the
// per-month figures for future budgeted months; proration only applies to
// hybridYearExpectedToDate below.
export function hybridYearTotals(
  getMonthCategoryBudget: (month: number, cat: Category) => number | null,
  monthlyActuals: MonthActuals[],
  asOfMonth: number
): Record<Category, number> {
  const targets = hybridMonthlyCategoryTargets(getMonthCategoryBudget, monthlyActuals, asOfMonth)
  const totals = {} as Record<Category, number>
  for (const cat of CATEGORIES) totals[cat] = targets[cat].reduce((sum, v) => sum + (v ?? 0), 0)
  return totals
}

// Cumulative hybrid target through today — seasonality-aware (built from
// each month's own target rather than a flat day-of-year share of the
// annual total, same reasoning as the Dashboard's year revenue pace fix),
// and using the hybrid (budget-or-actual-fallback) figure for each fully
// elapsed month so an unbudgeted past month doesn't understate "expected"
// the same way it doesn't understate the annual total above.
export function hybridYearExpectedToDate(
  getMonthCategoryBudget: (month: number, cat: Category) => number | null,
  monthlyActuals: MonthActuals[],
  asOfMonth: number,
  asOfDay: number,
  year: number = currentYear()
): Record<Category, number> {
  const targets = hybridMonthlyCategoryTargets(getMonthCategoryBudget, monthlyActuals, asOfMonth)
  const frac = asOfDay / daysInMonth(year, asOfMonth)
  const result = {} as Record<Category, number>
  for (const cat of CATEGORIES) {
    let sum = 0
    for (let m = 1; m < asOfMonth; m++) sum += targets[cat][m - 1] ?? 0
    sum += (targets[cat][asOfMonth - 1] ?? 0) * frac
    result[cat] = sum
  }
  return result
}

// A different question from hybridYearTotals above: "what will the year actually total,"
// not "what did we plan for the year." Already-closed months use the real actual whenever
// one has synced — a stale/inaccurate past budget shouldn't get carried into this figure
// just because a budget_targets row happens to exist for that month — falling back to that
// month's budget only where nothing has synced yet. The current month still counts its full
// budget, unprorated (there's no "actual for the rest of this month" to substitute), same as
// every future month — identical to hybridYearTotals for both of those. Requested by the user
// 2026-09-24, specifically for the Edit Budget page's Total tab display — deliberately NOT
// used anywhere hybridYearTotals serves as a pacing *target* (Budget Pace's % cards, Edit
// Budget's own Live Preview pace cards, Cash Flow, the Labor tab's projected revenue, Revenue
// Modeling), since a target should stay what was actually budgeted, not quietly become the
// actual for a month that's already over.
export function hybridYearTotalsPastActual(
  getMonthCategoryBudget: (month: number, cat: Category) => number | null,
  monthlyActuals: MonthActuals[],
  asOfMonth: number
): Record<Category, number> {
  const totals = {} as Record<Category, number>
  for (const cat of CATEGORIES) {
    let sum = 0
    for (let m = 1; m <= 12; m++) {
      if (m < asOfMonth) {
        const actualsData = monthlyActuals[m - 1]
        sum += actualsData?.hasData ? (actualsData.totals[cat] ?? 0) : (getMonthCategoryBudget(m, cat) ?? 0)
      } else {
        sum += getMonthCategoryBudget(m, cat) ?? 0
      }
    }
    totals[cat] = sum
  }
  return totals
}

export function useBudgetYear(year: number = currentYear()) {
  const monthlyData = ref<MonthData[]>([])
  const loadError = ref<string | null>(null)
  const loading = ref(true)

  async function loadYear() {
    loading.value = true
    loadError.value = null
    try {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => $fetch<MonthData>('/api/budget/targets', { query: { year, month: i + 1 } }))
      )
      monthlyData.value = results
    } catch (err: any) {
      loadError.value = err?.data?.statusMessage || err?.message || 'Failed to load budget data'
    } finally {
      loading.value = false
    }
  }
  onMounted(loadYear)

  return { monthlyData, loadError, loading, loadYear }
}

// Real calendar-date closedness for daily_line_items/budget_targets — the
// real synced data these two feed off of, not the still-sample-data P&L
// page's own narration date. Mirrors the same check in
// server/api/budget/copy-into-month.post.ts.
export function isMonthClosed(year: number, month: number): boolean {
  return month < firstOpenMonth(year)
}

// The one month that's neither closed nor entirely in the future — the
// only month where "actuals so far" is a partial, still-growing number
// rather than a final result or nothing at all.
export function isMonthCurrent(year: number, month: number): boolean {
  const now = businessDateParts()
  return year === now.year && month === now.month
}

// How many months of `year` have started as of the real calendar date —
// i.e. could plausibly have actuals synced by now (the current month
// counts, partial as it is). 0 for a year that hasn't started yet, 12 for
// one that's fully in the past.
export function monthsElapsedInYear(year: number): number {
  const now = businessDateParts()
  if (year < now.year) return 12
  if (year > now.year) return 0
  return now.month
}

// Real "as of" day/month — the Month view's pace/projection math on Budget
// Pace and Edit Budget's Live Preview card divides real actual-to-date by
// how far through the month has really elapsed, so it needs today's actual
// date, not a frozen narration date (this used to be a fixed AS_OF_MONTH/
// AS_OF_DAY=Jul 16, left over from when this page showed frozen sample
// data — pacing real actuals off a stale day-16 fraction nearly doubled
// every month-end projection once the real month was ~28 days in,
// confirmed against production 2026-07-29).
// A year that hasn't started yet (next year's plan) has nothing elapsed: month 1, day 0.
// A year that's fully over reads as its last day, Dec 31. To ask which months are finished
// (actuals) use firstOpenMonth(), which is 13 for a finished year: month < currentAsOfMonth()
// would leave its December on budget.
export function currentAsOfMonth(year: number = currentYear()): number {
  const now = businessDateParts()
  if (year > now.year) return 1
  return now.year === year ? now.month : 12
}
export function currentAsOfDay(year: number = currentYear()): number {
  const now = businessDateParts()
  if (year > now.year) return 0
  return now.year === year ? now.day : daysInMonth(year, 12)
}

export type MonthActuals = { month: number, hasData: boolean, totals: Record<Category, number>, ownerCompLabor: number }

// Real per-month actuals from daily_line_items, independent of
// budget_targets — see actuals.get.ts. Empty (hasData: false for every
// month) until a real QBO backfill/sync has populated this year's data.
export function useActualsYear(year: number = currentYear()) {
  const monthlyActuals = ref<MonthActuals[]>([])
  const loadError = ref<string | null>(null)

  async function loadActualsYear() {
    loadError.value = null
    try {
      const result = await $fetch<{ year: number, months: MonthActuals[] }>('/api/budget/actuals', { query: { year } })
      monthlyActuals.value = result.months
    } catch (err: any) {
      loadError.value = err?.data?.statusMessage || err?.message || 'Failed to load actuals'
    }
  }
  onMounted(loadActualsYear)

  return { monthlyActuals, loadError, loadActualsYear }
}

// direction: for revenue and other income, running ahead of budget pace is
// good; for the cost categories (cogs/labor/opex/other expense), running
// ahead of budget pace means overspending, so the same ratio needs the
// opposite color interpretation. Every category has a real direction now
// that the single 'other' bucket has been split (2026-07-29) into
// other_income/other_expense by actual QBO sign, rather than 'other'
// needing a neutral carve-out.
export type Direction = 'higher-is-better' | 'higher-is-worse'
export const CATEGORY_DIRECTION: Record<Category, Direction> = {
  revenue: 'higher-is-better', cogs: 'higher-is-worse', labor: 'higher-is-worse', opex: 'higher-is-worse',
  other_income: 'higher-is-better', other_expense: 'higher-is-worse'
}

// Real fraction of the year elapsed so far — replaces the old fixed 197/365
// (~Jul 16) sample narration fraction for the same reason as
// currentAsOfMonth/currentAsOfDay above. Shared here so every page
// computing a year-pace expectation (Budget Pace's Year toggle, Edit
// Budget's year live preview) uses the identical real number.
export function currentYearDayFraction(year: number = currentYear()): number {
  const now = businessDateParts()
  if (now.year < year) return 0
  if (now.year > year) return 1
  return dayOfYear(year, now.month, now.day) / daysInYear(year)
}

export function paceStatus(actualPct: number, expectedPct: number, direction: Direction) {
  const diff = direction === 'higher-is-better' ? expectedPct - actualPct : actualPct - expectedPct
  if (diff <= 0) return 'good'
  if (diff <= 10) return 'warning'
  if (diff <= 25) return 'serious'
  return 'critical'
}

// Row shading for budget-vs-projected/actual tables (Edit Budget, Revenue):
// a continuous red/neutral/green scale instead of paceStatus's four steps, so
// the biggest divergences visibly outrank the merely-off ones. Strength
// blends two things on purpose — percent off budget AND dollars off — because
// either alone misleads: a $24 miss on a $100 line is a huge percentage but
// immaterial, while $2K over on a $100K category is material-looking dollars
// but only 2%. Geometric mean of the two, so a row needs to be meaningfully
// large on both to reach full shade. `bad` = running worse than budget in
// this category's direction (over on costs, under on revenue); `good` = better.
const TINT_FULL_PCT = 0.30 // 30% off budget counts as full percent-strength
const TINT_MIN_PCT = 0.03 // under 3% off is noise, never shaded
const TINT_MIN_DOLLARS = 50 // under $50 off is immaterial, never shaded
const TINT_FULL_DOLLARS = 500 // $500 off (beyond the minimum) is full dollar-strength
const TINT_MIN_STRENGTH = 0.12 // below this the shade is indistinguishable from neutral
export type VarianceTint = { tone: 'bad' | 'good' | 'neutral', strength: number }
export function varianceTint(direction: Direction, budget: number, compared: number): VarianceTint {
  const neutral: VarianceTint = { tone: 'neutral', strength: 0 }
  if (!budget) return neutral
  const worse = direction === 'higher-is-worse' ? compared - budget : budget - compared
  const dollars = Math.abs(worse)
  const pct = dollars / Math.abs(budget)
  if (pct < TINT_MIN_PCT || dollars < TINT_MIN_DOLLARS) return neutral
  const pctFactor = Math.min(1, pct / TINT_FULL_PCT)
  const dollarFactor = Math.min(1, (dollars - TINT_MIN_DOLLARS) / (TINT_FULL_DOLLARS - TINT_MIN_DOLLARS))
  const strength = Math.sqrt(pctFactor * dollarFactor)
  if (strength < TINT_MIN_STRENGTH) return neutral
  return { tone: worse > 0 ? 'bad' : 'good', strength }
}
export function tintRowClass(tint?: VarianceTint): string {
  if (!tint || tint.tone === 'neutral') return ''
  return tint.tone === 'bad'
    ? 'var-bad'
    : 'var-good'
}
export function tintRowStyle(tint?: VarianceTint): Record<string, string> | undefined {
  if (!tint || tint.tone === 'neutral') return undefined
  return { '--tint': tint.strength.toFixed(3) }
}

export type CategoryBenchmark = { category: string, targetPct: number, warningPct: number, seriousPct: number, criticalPct: number }

// Cost-ratio status (COGS/labor/prime-cost % of revenue) against
// category_benchmarks — a different shape from paceStatus above (which
// compares a period's *elapsed-time* pace against a dollar budget).
// targetPct/warningPct/seriousPct are ascending absolute pct-of-revenue
// ceilings: at/below target is 'good', and each successive ceiling crossed
// bumps the status up one level. criticalPct is stored for reference but
// unused here — anything past seriousPct is already 'critical'.
export function benchmarkStatus(actualPct: number, benchmark: CategoryBenchmark | undefined): 'good' | 'warning' | 'serious' | 'critical' | null {
  if (!benchmark) return null
  if (actualPct <= benchmark.targetPct) return 'good'
  if (actualPct <= benchmark.warningPct) return 'warning'
  if (actualPct <= benchmark.seriousPct) return 'serious'
  return 'critical'
}

// Net income is never entered directly — no real QBO account represents it
// (see schema.sql) — so it's always derived as revenue - cogs - labor -
// opex + other_income - other_expense. other_income/other_expense are
// optional here (default 0) so callers still on sample data (the P&L page)
// that don't have those figures at all don't need to pass zeros
// explicitly.
export function netIncome(actuals: Record<'revenue' | 'cogs' | 'labor' | 'opex', number> & Partial<Record<'other_income' | 'other_expense', number>>) {
  return actuals.revenue - actuals.cogs - actuals.labor - actuals.opex + (actuals.other_income ?? 0) - (actuals.other_expense ?? 0)
}
