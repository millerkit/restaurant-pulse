// Subcategory-level "what's driving it" breakdown behind a flagged COGS,
// Labor, or Opex row on the Budget Pace page's Overspending section —
// moved here 2026-08-20 from the old standalone P&L Drill-Downs page (see
// CLAUDE.md's "Budget Pace / Drill-Downs consolidation" section; COGS
// itself added same day, right after, at the user's request — the old
// Drill-Downs page never had a COGS section, but nothing about COGS
// structurally prevents one: it has real per-account daily_line_items
// actuals and real budget_targets the same way Labor/Opex do, split into
// Food/Beverage/Other via accounts.subcategory — see the Budget tab's
// "COGS budgeted as % of revenue" section in CLAUDE.md). That page's Month-grain
// subcategory pacing turned out to be structurally unreliable for lumpy
// fixed costs (rent posts as one lump on day 1, a utility bill posts once a
// month) — a flat day-fraction proration reads a fully-posted rent payment
// as "63% ahead of pace" and an unposted utility bill as "77% behind pace"
// right up until it lands. Year-grain doesn't have this problem: every
// fully-elapsed month contributes its whole budgeted amount unprorated (see
// budgetSubcategoryTotalsForPeriod below), so month-counting is naturally
// the right unit for a monthly-recurring lump cost — only the current stub
// month carries any proration error at all.
//
// Per the user's explicit 2026-08-20 decision: Fixed opex keeps this same
// per-subcategory pace comparison at NEITHER grain — it's already excluded
// from the opex_variable benchmark because it isn't controllable month to
// month, so pretending precision about whether a fixed cost is "ahead" or
// "behind" pace was never honest, at Month or Year. opexFixed below is
// therefore just each subcategory's real dollar total for the period, no
// expected/flagged/pctChange fields at all. Labor and Variable Opex keep
// the full pace comparison at both grains, per the user's read that they
// don't share Fixed's single-lump-payment problem badly enough to justify
// losing Month-grain detail.
//
// Known limitation, not reconciled here: this file's budget-pace proration
// (flat day-fraction at Month grain) is computed independently from
// useBudgetData.ts's monthExpectedOpex (which special-cases rent/loan
// interest's known lump-sum posting days) — the two can disagree to the
// dollar for opex specifically. Unifying them is a deeper change than this
// pass's page-structure consolidation; flagged in CLAUDE.md's "Not yet done".
type Period = 'month' | 'year'

function daysInMonthUTC(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate()
}

// This restaurant only started genuinely budgeting from Jul 2026 onward
// (after the location move) — Jan-Jun 2026's budget_targets rows were
// filled in from actuals after each month closed, not real forward-looking
// budgets, so comparing "actual vs. itself" there would never flag
// anything. Same hardcoded constant as pl.get.ts used before this move —
// see that file's history in CLAUDE.md.
const UNBUDGETED_YEAR = 2026
const UNBUDGETED_MONTHS = new Set([1, 2, 3, 4, 5, 6])
function isUnbudgetedMonth(year: number, month: number): boolean {
  return year === UNBUDGETED_YEAR && UNBUDGETED_MONTHS.has(month)
}

function isOperatingDay(date: Date): boolean {
  return date.getUTCDay() !== 1 // Date#getUTCDay(): 0=Sun...6=Sat, 1=Mon is the closed day
}
function countOperatingDays(start: string, end: string): number {
  let count = 0
  const d = new Date(`${start}T00:00:00Z`)
  const endD = new Date(`${end}T00:00:00Z`)
  while (d <= endD) {
    if (isOperatingDay(d)) count++
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return count
}
function monthOperatingDayFraction(year: number, month: number, throughDay: number): number {
  const dim = daysInMonthUTC(year, month - 1)
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(dim).padStart(2, '0')}`
  const totalOperatingDays = countOperatingDays(monthStart, monthEnd)
  if (totalOperatingDays === 0) return 0
  const throughDate = `${year}-${String(month).padStart(2, '0')}-${String(Math.min(throughDay, dim)).padStart(2, '0')}`
  return countOperatingDays(monthStart, throughDate) / totalOperatingDays
}

// "As of" here must be the real wall-clock date (matching
// useBudgetData.ts's currentAsOfMonth/currentAsOfDay, which this data now
// sits underneath on the Budget Pace page), not the max date actually
// synced into daily_line_items — those two can genuinely differ by weeks
// (e.g. local dev's sync lags real "today" by however long since the last
// backfill). Using the synced-data max here would silently paint a stale
// month as "today," disagreeing with the Overspending row it's expanding
// underneath. IANA-zone-aware for the same reason qbo-sync-runner.ts's own
// localToday is — the server's clock is UTC, and plain UTC arithmetic can
// land on the wrong local calendar day. Kept as a small local duplicate
// rather than a shared import, same call qbo-sync-runner.ts already made
// for its own copy.
const RESTAURANT_TIME_ZONE = 'America/New_York'
function localToday(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (type: string) => parts.find(p => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

import { payrollFractionThrough } from '#shared/utils/labor-model'

export default defineEventHandler((event) => {
  const db = useDb()

  // Guards "no synced data at all yet" — distinct from asOfDate below,
  // which is real today regardless of how stale the actual data is.
  const { date: latestSyncedDate } = db.prepare('SELECT MAX(date) AS date FROM daily_line_items').get() as { date: string | null }
  if (!latestSyncedDate) {
    return { asOfDate: null }
  }
  // ?year= of a finished year reads as of its Dec 31, with every budget counted in full (nothing is still
  // to post), so `finished` skips every "how much should have landed by today" factor below.
  const today = localToday(RESTAURANT_TIME_ZONE)
  const requestedYear = Number(getQuery(event).year)
  const finished = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear < Number(today.slice(0, 4))
  const asOfDate = finished ? `${requestedYear}-12-31` : today
  const [asOfYear, asOfMonth, asOfDay] = asOfDate.split('-').map(Number)

  const LABEL_CASE = `CASE WHEN a.subcategory = 'Labor' THEN 'Other Labor' ELSE COALESCE(a.subcategory, a.name) END`
  function subcategoryTotalsForRange(category: 'cogs' | 'labor' | 'opex', start: string, end: string, costBehavior?: 'fixed' | 'variable') {
    const rows = db.prepare(`
      SELECT ${LABEL_CASE} AS label, SUM(dli.amount) AS total
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.category = ? AND dli.date BETWEEN ? AND ?
        ${costBehavior ? 'AND a.cost_behavior = ?' : ''}
      GROUP BY ${LABEL_CASE}
      ORDER BY total DESC
    `).all(...(costBehavior ? [category, start, end, costBehavior] : [category, start, end])) as { label: string, total: number }[]
    return rows
  }

  function budgetSubcategoryTotalsForMonth(category: 'cogs' | 'labor' | 'opex', year: number, month: number, costBehavior?: 'fixed' | 'variable') {
    const rows = db.prepare(`
      SELECT ${LABEL_CASE} AS label, SUM(bt.amount) AS total
      FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
      WHERE a.category = ? AND bt.year = ? AND bt.month = ?
        AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_account_id = a.id)
        ${costBehavior ? 'AND a.cost_behavior = ?' : ''}
      GROUP BY ${LABEL_CASE}
    `).all(...(costBehavior ? [category, year, month, costBehavior] : [category, year, month])) as { label: string, total: number }[]
    return rows
  }

  function mergeAdd(map: Map<string, number>, rows: { label: string, total: number }[]) {
    for (const r of rows) map.set(r.label, (map.get(r.label) ?? 0) + r.total)
  }

  // Account-level actuals/budget, keyed by "<subcategory label>|<account name>",
  // so a flagged subcategory tile (or an over-pace category with no flagged
  // tile) can say WHICH accounts are behind the overrun. Added 2026-11-07
  // after the user pointed out "Other Operating Expenses +1374%" didn't say
  // what inside it was costly. Same proration rules as the subcategory totals.
  type AcctRow = { label: string, account: string, total: number, num?: string | null }
  function accountTotalsForRange(category: 'cogs' | 'labor' | 'opex', start: string, end: string, costBehavior?: 'fixed' | 'variable'): AcctRow[] {
    return db.prepare(`
      SELECT ${LABEL_CASE} AS label, a.name AS account, SUM(dli.amount) AS total
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.category = ? AND dli.date BETWEEN ? AND ?
        ${costBehavior ? 'AND a.cost_behavior = ?' : ''}
      GROUP BY a.id
    `).all(...(costBehavior ? [category, start, end, costBehavior] : [category, start, end])) as AcctRow[]
  }
  function accountBudgetForMonth(category: 'cogs' | 'labor' | 'opex', year: number, month: number, costBehavior?: 'fixed' | 'variable'): AcctRow[] {
    return db.prepare(`
      SELECT ${LABEL_CASE} AS label, a.name AS account, a.account_number AS num, SUM(bt.amount) AS total
      FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
      WHERE a.category = ? AND bt.year = ? AND bt.month = ?
        AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_account_id = a.id)
        ${costBehavior ? 'AND a.cost_behavior = ?' : ''}
      GROUP BY a.id
    `).all(...(costBehavior ? [category, year, month, costBehavior] : [category, year, month])) as AcctRow[]
  }
  // How much of a current-month account's budget should have posted by today.
  // Labor posts on Friday payrolls (counted through yesterday: the sync runs mornings),
  // except ICHRA Administration (6068), a once-a-month charge. Variable opex other than the
  // sales-driven processing fees (62xx) posts as monthly bills with no known date, so it is
  // judged against the whole month's budget (it can be over, never "behind"). COGS and
  // processing fees accrue with service nights, except Stripe Fees (6210), which post in
  // monthly lumps since Chef's Counter left Stripe (2026-12-18) and are judged like a bill.
  function paceFactorFor(category: 'cogs' | 'labor' | 'opex', num: string | null, year: number, month: number): number {
    if (finished) return 1
    if (category === 'labor') {
      if (num === '6068') return asOfDay >= 2 ? 1 : 0
      // Commission depends on which events ran, not on paychecks: judged against the whole month.
      if (num === '6001') return 1
      // Group plan premiums are one bill, paid late in the month for the next one.
      if (num === '6061' || num === '6062' || num === '6067') return 1
      return payrollFractionThrough(year, month, asOfDay - 1)
    }
    if (category === 'opex' && (!(num ?? '').startsWith('62') || num === '6210')) return 1
    return monthOperatingDayFraction(year, month, asOfDay)
  }
  function accountExpectedForPeriod(category: 'cogs' | 'labor' | 'opex', year: number, fromMonth: number, throughMonth: number, costBehavior?: 'fixed' | 'variable') {
    const map = new Map<string, number>()
    const add = (rows: AcctRow[], factor = 1) => { for (const r of rows) { const k = `${r.label}|${r.account}`; map.set(k, (map.get(k) ?? 0) + r.total * factor) } }
    for (let m = fromMonth; m <= throughMonth; m++) {
      const isCurrentMonth = m === throughMonth
      if (isUnbudgetedMonth(year, m)) {
        const dim = daysInMonthUTC(year, m - 1)
        const start = `${year}-${String(m).padStart(2, '0')}-01`
        const end = isCurrentMonth ? asOfDate : `${year}-${String(m).padStart(2, '0')}-${String(dim).padStart(2, '0')}`
        add(accountTotalsForRange(category, start, end, costBehavior))
      } else {
        if (!isCurrentMonth) { add(accountBudgetForMonth(category, year, m, costBehavior)); continue }
        // Current month: each account is judged by how it really posts (see paceFactorFor).
        for (const r of accountBudgetForMonth(category, year, m, costBehavior)) add([r], paceFactorFor(category, r.num ?? null, year, m))
      }
    }
    return map
  }
  // Accounts running over their expected amount, biggest $ overage first.
  // Tiny overages (< $25) are noise, so they're dropped.
  type AccountDelta = { account: string, amount: number, expected: number, over: number }
  function overAccounts(actual: AcctRow[], expected: Map<string, number>, onlyLabel?: string): AccountDelta[] {
    const keys = new Set<string>([...expected.keys(), ...actual.map(a => `${a.label}|${a.account}`)])
    const actualByKey = new Map(actual.map(a => [`${a.label}|${a.account}`, a.total]))
    const out: AccountDelta[] = []
    for (const k of keys) {
      const [label, ...rest] = k.split('|')
      if (onlyLabel !== undefined && label !== onlyLabel) continue
      const amount = actualByKey.get(k) ?? 0
      const exp = expected.get(k) ?? 0
      const over = amount - exp
      if (over >= 25) out.push({ account: rest.join('|'), amount, expected: exp, over })
    }
    return out.sort((a, b) => b.over - a.over)
  }

  // For Month: just asOfMonth's own budget, prorated to today. For Year:
  // every elapsed month Jan-through-asOfMonth summed — every month here
  // contributes its whole budgeted amount unprorated *except* the current,
  // still-in-progress one, which alone gets prorated down to "expected so
  // far." That's why Year-grain pacing is structurally more trustworthy for
  // a monthly-recurring lump cost than Month-grain: at Year grain only one
  // month out of the period carries any proration uncertainty at all.
  function budgetSubcategoryTotalsForPeriod(category: 'cogs' | 'labor' | 'opex', year: number, fromMonth: number, throughMonth: number, costBehavior?: 'fixed' | 'variable') {
    const map = new Map<string, number>()
    for (let m = fromMonth; m <= throughMonth; m++) {
      const isCurrentMonth = m === throughMonth
      if (isUnbudgetedMonth(year, m)) {
        const dim = daysInMonthUTC(year, m - 1)
        const start = `${year}-${String(m).padStart(2, '0')}-01`
        const end = isCurrentMonth ? asOfDate : `${year}-${String(m).padStart(2, '0')}-${String(dim).padStart(2, '0')}`
        mergeAdd(map, subcategoryTotalsForRange(category, start, end, costBehavior))
      } else {
        const rows = budgetSubcategoryTotalsForMonth(category, year, m, costBehavior)
        if (isCurrentMonth) {
          const fraction = finished ? 1 : category === 'labor' ? payrollFractionThrough(year, m, asOfDay - 1) : monthOperatingDayFraction(year, m, asOfDay)
          mergeAdd(map, rows.map(r => ({ label: r.label, total: r.total * fraction })))
        } else {
          mergeAdd(map, rows)
        }
      }
    }
    return Array.from(map, ([label, total]) => ({ label, total }))
  }

  function periodRange(period: Period): { start: string, end: string } {
    if (period === 'month') return { start: `${asOfYear}-${String(asOfMonth).padStart(2, '0')}-01`, end: asOfDate }
    return { start: `${asOfYear}-01-01`, end: asOfDate }
  }

  const DEFAULT_MATERIALITY_THRESHOLD: Record<Period, number> = { month: 250, year: 1000 }
  const thresholdsRow = db.prepare('SELECT month_threshold AS monthThreshold, year_threshold AS yearThreshold FROM drilldown_thresholds WHERE id = 1')
    .get() as { monthThreshold: number, yearThreshold: number } | undefined
  const MATERIALITY_THRESHOLD_BY_PERIOD: Record<Period, number> = {
    month: thresholdsRow?.monthThreshold ?? DEFAULT_MATERIALITY_THRESHOLD.month,
    year: thresholdsRow?.yearThreshold ?? DEFAULT_MATERIALITY_THRESHOLD.year
  }
  // hasBudget distinguishes "no budget_targets row exists at all for this
  // subcategory" from "a real budget_targets row exists but sums to $0 or
  // negative" (a genuine expected-credit month, or a $0 placeholder) — both
  // used to collapse into expectedAmount defaulting to 0 via `?? 0`, which
  // mislabeled the latter as "not budgeted" even though a real comparison
  // figure existed. Either way, a percentage-vs-expected still isn't
  // meaningful (dividing by a non-positive number produces a swing that can
  // flip sign in a confusing way), so pctChange stays null for both — only
  // the client-facing label text differs, driven by this flag.
  function flagRows(rows: { label: string, total: number }[], expected: Map<string, number>, threshold: number, accountsFor?: (label: string) => AccountDelta[]) {
    return rows.map(r => {
      const accounts = accountsFor ? accountsFor(r.label).slice(0, 4) : []
      const hasBudget = expected.has(r.label)
      const expectedAmount = expected.get(r.label) ?? 0
      const delta = r.total - expectedAmount
      if (expectedAmount <= 0) {
        return { label: r.label, amount: r.total, comparisonAmount: expectedAmount, hasBudget, flagged: Math.abs(r.total) >= threshold, pctChange: null, accounts }
      }
      const pctChange = (delta / expectedAmount) * 100
      const flagged = Math.abs(r.total) >= threshold && Math.abs(delta) >= threshold && Math.abs(delta) >= expectedAmount * 0.5
      return { label: r.label, amount: r.total, comparisonAmount: expectedAmount, hasBudget, flagged, pctChange, accounts }
    })
  }

  const PERIODS: Period[] = ['month', 'year']
  const detail: Record<Period, {
    cogs: { label: string, amount: number, comparisonAmount: number, hasBudget: boolean, flagged: boolean, pctChange: number | null, accounts: AccountDelta[] }[]
    labor: { label: string, amount: number, comparisonAmount: number, hasBudget: boolean, flagged: boolean, pctChange: number | null, accounts: AccountDelta[] }[]
    opexFixed: { label: string, amount: number, lastMonth: number | null, budgeted: number | null }[]
    opexVariable: { label: string, amount: number, comparisonAmount: number, hasBudget: boolean, flagged: boolean, pctChange: number | null, accounts: AccountDelta[] }[]
    topAccounts: { cogs: AccountDelta[], labor: AccountDelta[], opex: AccountDelta[] }
  }> = {} as any

  for (const p of PERIODS) {
    const { start, end } = periodRange(p)
    const fromMonth = p === 'month' ? asOfMonth : 1
    const threshold = MATERIALITY_THRESHOLD_BY_PERIOD[p]

    // COGS subcategories (Food/Beverage/Other, via accounts.subcategory —
    // see this file's header comment) get the same full pace comparison as
    // Labor/Variable Opex, not the Fixed-opex plain-totals treatment: food
    // and beverage costs accrue continuously as vendor invoices/inventory
    // move, not as a single monthly lump the way rent does, so they don't
    // share Fixed opex's proration problem.
    const cogsRows = subcategoryTotalsForRange('cogs', start, end)
    const cogsExpected = new Map(budgetSubcategoryTotalsForPeriod('cogs', asOfYear, fromMonth, asOfMonth).map(r => [r.label, r.total]))

    const laborRows = subcategoryTotalsForRange('labor', start, end)
    const laborExpected = new Map(budgetSubcategoryTotalsForPeriod('labor', asOfYear, fromMonth, asOfMonth).map(r => [r.label, r.total]))

    const opexVariableRows = subcategoryTotalsForRange('opex', start, end, 'variable')
    const opexVariableExpected = new Map(budgetSubcategoryTotalsForPeriod('opex', asOfYear, fromMonth, asOfMonth, 'variable').map(r => [r.label, r.total]))

    // Fixed opex: plain totals only, no expected/flagged — see this file's
    // header comment for why a pace comparison is never shown for it.
    const opexFixedRows = subcategoryTotalsForRange('opex', start, end, 'fixed')

    // Account-level view (added 2026-11-07). Variable opex only for opex —
    // fixed opex isn't judged against pace.
    const cogsAcct = accountTotalsForRange('cogs', start, end)
    const cogsAcctExp = accountExpectedForPeriod('cogs', asOfYear, fromMonth, asOfMonth)
    const laborAcct = accountTotalsForRange('labor', start, end)
    const laborAcctExp = accountExpectedForPeriod('labor', asOfYear, fromMonth, asOfMonth)
    const opexAcct = accountTotalsForRange('opex', start, end, 'variable')
    const opexAcctExp = accountExpectedForPeriod('opex', asOfYear, fromMonth, asOfMonth, 'variable')

    // Fixed opex context (Month only): last full month's total and this
    // month's whole budget, so a fixed tile can say "same as last month" or
    // "not posted yet" instead of implying a pace judgment.
    const fixedContext = new Map<string, { lastMonth: number | null, budgeted: number | null }>()
    if (p === 'month') {
      const py = asOfMonth === 1 ? asOfYear - 1 : asOfYear
      const pm = asOfMonth === 1 ? 12 : asOfMonth - 1
      const pStart = `${py}-${String(pm).padStart(2, '0')}-01`
      const pEnd = `${py}-${String(pm).padStart(2, '0')}-${String(daysInMonthUTC(py, pm - 1)).padStart(2, '0')}`
      const last = new Map(subcategoryTotalsForRange('opex', pStart, pEnd, 'fixed').map(r => [r.label, r.total]))
      const bud = isUnbudgetedMonth(asOfYear, asOfMonth)
        ? new Map<string, number>()
        : new Map(budgetSubcategoryTotalsForMonth('opex', asOfYear, asOfMonth, 'fixed').map(r => [r.label, r.total]))
      for (const l of new Set([...last.keys(), ...bud.keys(), ...opexFixedRows.map(r => r.label)])) {
        fixedContext.set(l, { lastMonth: last.get(l) ?? null, budgeted: bud.get(l) ?? null })
      }
    }

    detail[p] = {
      cogs: flagRows(cogsRows, cogsExpected, threshold, l => overAccounts(cogsAcct, cogsAcctExp, l)),
      labor: flagRows(laborRows, laborExpected, threshold, l => overAccounts(laborAcct, laborAcctExp, l)),
      opexFixed: opexFixedRows.map(r => ({ label: r.label, amount: r.total, lastMonth: fixedContext.get(r.label)?.lastMonth ?? null, budgeted: fixedContext.get(r.label)?.budgeted ?? null })),
      opexVariable: flagRows(opexVariableRows, opexVariableExpected, threshold, l => overAccounts(opexAcct, opexAcctExp, l)),
      topAccounts: {
        cogs: overAccounts(cogsAcct, cogsAcctExp).slice(0, 5),
        labor: overAccounts(laborAcct, laborAcctExp).slice(0, 5),
        opex: overAccounts(opexAcct, opexAcctExp).slice(0, 5)
      }
    }
  }

  return { asOfDate, asOfYear, asOfMonth, asOfDay, detail, thresholds: MATERIALITY_THRESHOLD_BY_PERIOD }
})
