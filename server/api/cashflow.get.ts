import { ensureForecastsFresh } from '../utils/capacity-forecast'
import { countPaydays, paydaysInMonth } from '#shared/utils/labor-model'
import { businessToday, currentYear, firstOpenMonth } from '#shared/utils/business-year'
import { GIFT_CARD_TRACKING_START } from '../utils/qbo-gift-card-sync'
import { estimateDecemberGiftCards, type DecemberGiftCardEstimate, type GiftCardDay } from '../utils/gift-card-estimate'
// Backs the Cash Flow tab (see CLAUDE.md's Debt Service / Cash Flow tab
// section) — the second of the "Two Parallel Views" the source brief
// recommended: the P&L view (QBO budget, interest only, from the existing
// accounts/daily_line_items tables) vs. this Cash Flow view (full debt
// service — interest + principal + one-time catch-up interest + reserve
// transfers — from loan_schedule, which QBO's P&L can never show).
//
// query: year. Year-to-date only — the page dropped its Month view
// 2026-08-11: a single in-progress month's accrued loan interest isn't
// posted until month-end, so a partial month never had a meaningful number
// to show here.
type LoanRow = { loan_key: string, lender: string, payment_date: string, payment_type: 'catch_up' | 'regular', interest: number, principal: number, total_payment: number, withdrawn_on?: string | null }
type ReserveTransferRow = { id: number, transfer_date: string, amount: number, note: string | null, source?: string }

// From this date on, the SBA loan's monthly payment is routed through the 1005
// loan reserve like every other loan (user's call 2026-10-08): the weekly
// transfer covers it, and each month the payment amount moves from the
// reserve to the SBA account. Payments before it were paid straight from
// operating cash, so history (and the Oct 12 payment, already funded in the
// SBA account) stays "direct". See CLAUDE.md's "SBA payments routed through
// the loan reserve" section.
const SBA_VIA_RESERVE_FROM = '2026-11-01'
function isReserveFunded(r: LoanRow): boolean {
  return r.loan_key !== 'sba' || r.payment_date >= SBA_VIA_RESERVE_FROM
}

// Pre-opening, non-cash reclassification/catch-up entries — real P&L
// expenses recognized well after the fact, for costs originally paid using
// loan proceeds before this restaurant opened at its current (Cambridge
// St) location. Left inside Net Income everywhere else in the app (each is
// a real, GAAP-correct expense — the Budget/P&L tabs should keep showing
// it), but added back specifically here for Free Cash Flow /
// reserve-building purposes, so a historical cash outflow that already
// happened — via a loan draw, well before this reserve-tracking period
// began — doesn't get counted against the reserve a second time. Matched
// by account_number, not id, per this file's own cross-environment
// discipline (see CLAUDE.md's "never key a script touching accounts... on
// raw id" rule). An optional [fromDate, throughDate] window (inclusive)
// scopes the add-back to only the pre-opening-period activity on that
// account — needed because an account can carry both a one-time pre-opening
// catch-up AND real, ongoing operating activity outside that window (e.g.
// the insurance account below), where a blanket account-wide add-back would
// wrongly exclude real current expense too.
const PRE_OPENING_NONCASH_ADJUSTMENTS: { accountNumber: string, label: string, fromDate?: string, throughDate?: string }[] = [
  {
    // 2026-09: a $60,000 "Pre-opening Rent Payments" asset reclassified to
    // expense (debit 6505 Pre-opening Rent Expense, credit the asset
    // account) — see CLAUDE.md's "Pre-opening rent reclass excluded from
    // Free Cash Flow" section. A dedicated account created solely for this
    // one-time entry, so no date window is needed.
    accountNumber: '6505',
    label: 'Pre-opening rent reclass'
  },
  {
    // 2026-09: a SaasAnt journal-entry import recognizing 2026's annual
    // prepaid insurance policy month by month, catching up entries the user
    // had neglected to create as they came due. Only the Jan–May coverage
    // (the pre-opening months, before the location move) is treated as
    // loan-financed, per the user's own scoping (2026-09-26) — June onward
    // is real ongoing operating expense at the new location and stays
    // inside Net Income/Free Cash Flow unadjusted. account_number 6752
    // ("Business insurance") also carries other real, unrelated insurance
    // activity in this window (a small recurring charge alongside each
    // catch-up entry) — folded into the add-back rather than singled out,
    // since it's real spend within the same pre-opening period covered by
    // the same reasoning, not something to carve out further.
    accountNumber: '6752',
    label: 'Pre-opening insurance catch-up (Jan–May)',
    fromDate: '2026-01-01',
    throughDate: '2026-05-31'
  },
  {
    // 2026-09: a $15,732.50 "Preopening Smallwares" asset reclassified to
    // expense (debit 6785 FOH Equipment:Serviceware (Durable), credit the
    // asset account) — plates/bowls/misc. serviceware bought before opening,
    // same reasoning as the rent reclass above. Unlike that dedicated
    // account, 6785 ("Serviceware (Durable)") is an ordinary variable-opex
    // account with real, substantial ongoing restocking purchases that
    // continue well past opening (confirmed against production: thousands
    // of dollars/month through at least August 2026) — a blanket
    // account-wide add-back would wrongly exclude that real current
    // spending. Scoped to the JE's own single date (2026-06-20, the
    // location-move day) rather than a wider window, same precision as the
    // day itself; a small amount of that day's real ordinary spend gets
    // folded in too (same acceptable imprecision as the insurance
    // catch-up's co-mingled charge above), since daily_line_items has no
    // finer, per-transaction grain to separate them.
    accountNumber: '6785',
    label: 'Pre-opening serviceware reclass',
    fromDate: '2026-06-20',
    throughDate: '2026-06-20'
  }
]

// A reserve-funded payment can leave the account a few days BEFORE its due date
// (the SBA payment is wired to Eastern Bank ahead of the 12th: Nov 9 for 11/12,
// Dec 7 for 12/12). The register import already counts that withdrawal in the
// balance, so a projection that also subtracts the schedule row on its due date
// takes the money out twice (Summary showed the Dec 20 reserve $1.1K short when
// it was really ~$5K ahead, 2026-12-10). Returns the rows still to leave the
// account: each one matched by a same-amount withdrawal in `transfersToDate`
// (the register, as of the projection date) within PREPAID_WINDOW_DAYS before
// its due date is dropped. A transfer settles one row only. A row marked
// paid early (withdrawn_on, scripts/mark-loan-prepaid.mjs) matches a
// same-amount withdrawal from that date on instead: the duplicate Jones
// payment of 2026-12-14 was applied to the Jan 15, 2027 installment.
// A lender with two rows on one date (catch-up + installment, Dec 20, 2026)
// paid with one bill payment shows as one withdrawal for their sum: that
// withdrawal settles both rows (tried before matching the rows one by one).
const PREPAID_WINDOW_DAYS = 10
function rowsNotYetWithdrawn(rows: LoanRow[], transfersToDate: ReserveTransferRow[]): LoanRow[] {
  const withdrawals = transfersToDate.filter(t => t.amount < 0).map(t => ({ ...t, used: false }))
  const dayMs = 86_400_000
  const take = (amount: number, paymentDate: string, withdrawnOn: string | null | undefined) => {
    const due = Date.parse(`${paymentDate}T00:00:00Z`)
    const hit = withdrawals.find((t) => {
      if (t.used || Math.abs(-t.amount - amount) > 0.01) return false
      const age = (due - Date.parse(`${t.transfer_date}T00:00:00Z`)) / dayMs
      if (age < 0) return false
      if (withdrawnOn) return t.transfer_date >= withdrawnOn
      return age <= PREPAID_WINDOW_DAYS
    })
    if (hit) hit.used = true
    return !!hit
  }
  const groups = new Map<string, LoanRow[]>()
  for (const r of rows) {
    const k = `${r.loan_key}|${r.payment_date}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  const settled = new Set<LoanRow>()
  for (const g of groups.values()) {
    if (g.length > 1) {
      const total = g.reduce((s, r) => s + r.total_payment, 0)
      const withdrawnOn = g.every(r => r.withdrawn_on === g[0]!.withdrawn_on) ? g[0]!.withdrawn_on : null
      if (take(total, g[0]!.payment_date, withdrawnOn)) { g.forEach(r => settled.add(r)); continue }
    }
    for (const r of g) if (take(r.total_payment, r.payment_date, r.withdrawn_on)) settled.add(r)
  }
  return rows.filter(r => !settled.has(r))
}

// Which reserve register rows are loan payments going out, as opposed to money moved in or taken back out.
// A withdrawal counts as one when it equals a reserve-funded payment (one schedule row, one lender's rows on
// a date, or a whole date's payments in one go) due within 10 days either side, or marked paid that day.
function loanPaymentTransferIds(rows: LoanRow[], transfers: ReserveTransferRow[]): Set<number> {
  const dayMs = 86_400_000
  const candidates: { date: string, amount: number }[] = []
  const sums = new Map<string, number>()
  for (const r of rows) {
    for (const date of new Set([r.payment_date, r.withdrawn_on ?? r.payment_date])) candidates.push({ date, amount: r.total_payment })
    for (const k of [`${r.payment_date}|${r.loan_key}`, `${r.payment_date}|`]) sums.set(k, (sums.get(k) ?? 0) + r.total_payment)
  }
  for (const [k, amount] of sums) candidates.push({ date: k.slice(0, 10), amount })
  const ids = new Set<number>()
  for (const t of transfers) {
    if (t.amount >= 0) continue
    const on = Date.parse(`${t.transfer_date}T00:00:00Z`)
    if (candidates.some(c => Math.abs(c.amount + t.amount) <= 0.01 && Math.abs(Date.parse(`${c.date}T00:00:00Z`) - on) <= PREPAID_WINDOW_DAYS * dayMs)) ids.add(t.id)
  }
  return ids
}

// Next Monday on/after asOfIso (asOfIso itself if it's already a Monday) —
// used to project a completion date from the current pace, since real
// transfers land on Mondays (see CLAUDE.md's reserve_transfers note).
function nextMonday(asOfIso: string): string {
  const d = new Date(`${asOfIso}T00:00:00Z`)
  const day = d.getUTCDay() // 0=Sun..6=Sat
  const daysUntilMonday = (8 - day) % 7
  d.setUTCDate(d.getUTCDate() + daysUntilMonday)
  return d.toISOString().slice(0, 10)
}

// Every Monday from nextMonday(startIso) through endIso inclusive — the
// deposit-date generator shared by reserveProgress()'s existing
// catch-up-date simulation and the 2027+ sustainability simulation below,
// so both use the same "deposits land on Mondays" assumption.
function mondaysThrough(startIso: string, endIso: string): string[] {
  const out: string[] = []
  for (let d = nextMonday(startIso); d <= endIso; ) {
    out.push(d)
    const next = new Date(`${d}T00:00:00Z`)
    next.setUTCDate(next.getUTCDate() + 7)
    d = next.toISOString().slice(0, 10)
  }
  return out
}

// Runs a weekly-deposit-vs-real-withdrawal-dates simulation between two
// dates and returns the ending balance and the lowest point the balance
// ever reaches — the same real running-balance technique
// reserveProgress()'s catch-up projection already uses (see CLAUDE.md's
// "Real running-balance reserve projection" section), generalized here so
// it can also simulate past the catch-up date into an ordinary year of
// twice-monthly payments.
function simulateReserveBalance(startBalance: number, startIso: string, endIso: string, weeklyAmount: number, withdrawalRows: LoanRow[]) {
  const deposits = mondaysThrough(startIso, endIso).map(d => ({ date: d, amount: weeklyAmount }))
  const withdrawals = withdrawalRows
    .filter(r => r.payment_date >= startIso && r.payment_date <= endIso)
    .map(r => ({ date: r.payment_date, amount: -r.total_payment }))
  const events = [...deposits, ...withdrawals].sort((a, b) => a.date.localeCompare(b.date) || (a.amount > 0 ? -1 : 1))
  let balance = startBalance
  let minBalance = balance
  for (const e of events) {
    balance += e.amount
    if (balance < minBalance) minBalance = balance
  }
  return { endBalance: balance, minBalance }
}

// Binary search: the smallest starting balance on startIso that keeps
// simulateReserveBalance's minBalance >= 0 all the way through endIso at a
// fixed weekly deposit rate. Used to find how big a cushion a given 2027+
// weekly rate actually needs, given real (unevenly-timed) payment dates.
function minStartingBalanceToSustain(startIso: string, endIso: string, weeklyAmount: number, withdrawalRows: LoanRow[]): number {
  let lo = 0, hi = 1_000_000
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    const { minBalance } = simulateReserveBalance(mid, startIso, endIso, weeklyAmount, withdrawalRows)
    if (minBalance < 0) lo = mid; else hi = mid
  }
  return Math.round(hi * 100) / 100
}

// Binary search: the smallest weekly deposit rate, starting from a real
// current balance, that both (a) never lets the running balance dip below
// zero before endIso (which also guarantees the catch-up payment itself
// can be made in full — see the reserveTarget comment above) and (b) ends
// endIso with at least targetEndBalance banked. Lets the reserve plan
// answer "what's the least I need to transfer the rest of this year to
// still be ready for next year," not just "what's the least to hit the
// catch-up alone."
function minWeeklyRateToReachTarget(startBalance: number, startIso: string, endIso: string, targetEndBalance: number, withdrawalRows: LoanRow[]): number {
  let lo = 0, hi = 50_000
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    const { endBalance, minBalance } = simulateReserveBalance(startBalance, startIso, endIso, mid, withdrawalRows)
    if (minBalance < 0 || endBalance < targetEndBalance) lo = mid; else hi = mid
  }
  return Math.round(hi * 100) / 100
}

export default defineEventHandler((event) => {
  const year = Number(getQuery(event).year)
  if (!Number.isInteger(year)) {
    throw createError({ statusCode: 400, statusMessage: 'year query param is required' })
  }
  return cashflowForYear(year)
})

// The whole Cash & Loans payload for one year. Also called by Home › Summary (owner's Cash and loans
// section) so its figures can't drift from this page's.
export function cashflowForYear(year: number) {
  const db = useDb()
  ensureForecastsFresh(db, useRuntimeConfig().qbo?.syncTimeZone)
  const today = businessToday()
  const yearStart = `${year}-01-01`
  const yearEndFull = `${year}-12-31`
  // Free Cash Flow compares actual net income (only ever known through
  // today) against debt service — so both sides of that comparison must be
  // capped at today too, or the Year view would subtract full-year
  // scheduled principal/catch-up (including payments months in the future,
  // like the Dec 20 catch-up) from a net income figure that only covers
  // Jan–today, understating cash position for months that haven't happened
  // yet.
  const yearEnd = yearEndFull < today ? yearEndFull : today
  const finished = year < currentYear(today)
  // From 2027 every loan payment comes out of the reserve for the whole year, so the loans' full cost
  // (interest and principal) is simply the money moved into the reserve. 2026 paid the SBA directly until
  // October and keeps its own arithmetic (see freeCashFlow below).
  const allFromReserve = yearStart >= SBA_VIA_RESERVE_FROM

  const allLoanRows = db.prepare('SELECT * FROM loan_schedule ORDER BY payment_date').all() as LoanRow[]

  function summarizeDebtService(rows: LoanRow[]) {
    const regular = rows.filter(r => r.payment_type === 'regular')
    const catchUp = rows.filter(r => r.payment_type === 'catch_up')
    return {
      principal: regular.reduce((s, r) => s + r.principal, 0),
      interest: regular.reduce((s, r) => s + r.interest, 0),
      catchUpInterest: catchUp.reduce((s, r) => s + r.interest, 0),
      totalCashOut: rows.reduce((s, r) => s + r.total_payment, 0),
      payments: rows.map(r => ({ loanKey: r.loan_key, lender: r.lender, date: r.payment_date, type: r.payment_type, interest: r.interest, principal: r.principal, total: r.total_payment }))
        .sort((a, b) => a.date.localeCompare(b.date))
    }
  }
  const yearRows = allLoanRows.filter(r => r.payment_date >= yearStart && r.payment_date <= yearEnd)

  // Reserve target: the full Dec 20, 2026 cash payment across the 7
  // original investor loans (catch-up interest + their first regular
  // installment) — $61,693.48. Widened 2026-08-15 from just the catch-up
  // interest portion ($50,562.50): that narrower figure was correct only
  // as long as the 7 loans' regular installment was assumed to come from
  // separate operating cash, per the filter comment on reserveFundedRows
  // above — the SaasAnt Expense import built that day draws their ENTIRE
  // Dec 20 payment (catch-up AND installment) from this same account, so
  // the target — "how much needs to be sitting here right before Dec 20"
  // — has to cover all of it, not just the catch-up piece. (This is a
  // separate widening from the one reverted 2026-07-31, which was about
  // folding Jones & Miller's OWN catch-up into a static target — that
  // reasoning still holds: their catch-up stays modeled as an ordinary
  // scheduled withdrawal in the simulation below, not part of this
  // target.) Computed from loan_schedule rather than hardcoded so it can't
  // drift from the actual imported schedule; catchUpDate is pulled the
  // same way.
  const catchUpLoanKeys = allLoanRows
    .filter(r => r.payment_type === 'catch_up' && r.loan_key !== 'jones' && r.loan_key !== 'miller')
    .map(r => r.loan_key)
  const catchUpRows = allLoanRows.filter(r => r.payment_type === 'catch_up' && catchUpLoanKeys.includes(r.loan_key))
  const catchUpDate = catchUpRows[0]?.payment_date ?? null
  const reserveTarget = allLoanRows
    .filter(r => catchUpLoanKeys.includes(r.loan_key) && r.payment_date === catchUpDate)
    .reduce((s, r) => s + r.total_payment, 0)

  // Every loan_schedule row that's actually paid out of this same reserve
  // account (QBO: "American Express Loan Reserve (1832)"). Widened
  // 2026-08-15 to all 9 private loans, not just Jones & Miller — the
  // SaasAnt Expense import built that day set up Chen/Savage/Schaefer/
  // Gilreath/Mis/Price/Reid's payments (including their Dec 20 catch-up +
  // first installment, not just the catch-up) to draw from this account
  // too, not from separate operating cash as originally assumed when this
  // filter was first written 2026-07-31. reserveTarget above stays scoped
  // to just the pure catch-up interest figure ($50,562.50) — the 7 loans'
  // regular installment is treated the same way Jones & Miller's regular
  // payments always have been: an ordinary withdrawal event in the
  // simulation below, not part of the minimum-balance target itself.
  const reserveFundedRows = allLoanRows.filter(isReserveFunded)

  const allTransfers = db.prepare('SELECT * FROM reserve_transfers ORDER BY transfer_date, id').all() as ReserveTransferRow[]
  // Last bank register import (null if never imported, or the table isn't migrated yet).
  let bankSync: { throughDate: string, endingBalance: number, importedAt: string } | null = null
  try {
    const b = db.prepare('SELECT through_date, ending_balance, imported_at FROM reserve_bank_sync WHERE id = 1').get() as { through_date: string, ending_balance: number, imported_at: string } | undefined
    if (b) bankSync = { throughDate: b.through_date, endingBalance: b.ending_balance, importedAt: b.imported_at }
  } catch { /* migration not applied yet */ }
  const plan = db.prepare('SELECT weekly_amount FROM reserve_plan WHERE id = 1').get() as { weekly_amount: number } | undefined
  // Gift cards sold/redeemed on QBO 2440 since the tracking start (nightly sync). The sync keeps two years
  // of history (for the December estimate); the cushion only sums from GIFT_CARD_TRACKING_START.
  type GiftCardTotals = { startDate: string, throughDate: string, syncedAt: string, sold: number, comped: number, redeemed: number, net: number }
  let giftCards: GiftCardTotals | null = null
  // The same since the tracking start whatever the year: Home › Summary's gift card tile.
  let giftCardsToDate: GiftCardTotals | null = null
  let giftCardDecemberEstimate: DecemberGiftCardEstimate | null = null
  try {
    const gs = db.prepare('SELECT start_date, through_date, synced_at FROM gift_card_sync WHERE id = 1').get() as { start_date: string, through_date: string, synced_at: string } | undefined
    if (gs) {
      // Sold counts only cards that brought in cash: comped cards (given away free, memo on the 4910 line) are
      // left out (2026-12-11, migration 0033).
      const totals = db.prepare('SELECT COALESCE(SUM(sold - comped), 0) AS sold, COALESCE(SUM(comped), 0) AS comped, COALESCE(SUM(redeemed), 0) AS redeemed FROM gift_card_activity WHERE date >= ? AND date <= ?')
      const r2 = (n: number) => Math.round(n * 100) / 100
      const between = (startDate: string, throughDate: string) => {
        if (startDate > throughDate) return null
        const t = totals.get(startDate, throughDate) as { sold: number, comped: number, redeemed: number }
        return { startDate, throughDate, syncedAt: gs.synced_at, sold: r2(t.sold), comped: r2(t.comped), redeemed: r2(t.redeemed), net: r2(t.sold - t.redeemed) }
      }
      giftCardsToDate = between(GIFT_CARD_TRACKING_START, gs.through_date)
      // This year's cushion counts only this year's cards: a card sold in December and used in January brought
      // its cash in the year before.
      giftCards = between(
        yearStart > GIFT_CARD_TRACKING_START ? yearStart : GIFT_CARD_TRACKING_START,
        yearEndFull < gs.through_date ? yearEndFull : gs.through_date
      )
      // Only for the year this page projects, and only once history has synced (null until then).
      if (gs.through_date.startsWith(`${year}-`)) {
        const days = db.prepare('SELECT date, sold - comped AS sold, redeemed FROM gift_card_activity WHERE date >= ? AND date <= ?')
          .all(`${year - 2}-01-01`, gs.through_date) as GiftCardDay[]
        giftCardDecemberEstimate = estimateDecemberGiftCards(days, gs.through_date)
      }
    }
  } catch { /* migration not applied yet */ }

  // Real, actual transfers only — see schema.sql's reserve_transfers
  // comment for why this replaced a fixed $/week schedule assumption (two
  // of the real Jul transfers were reversed the same week; the weekly
  // amount itself changed later). amount is signed, so a reversal nets out
  // naturally rather than needing special-casing here.
  function reserveProgress(asOfIso: string) {
    const toDate = allTransfers.filter(t => t.transfer_date <= asOfIso)
    // Draws still to leave the account (not already in the register balance, see rowsNotYetWithdrawn).
    const reserveDraws = rowsNotYetWithdrawn(reserveFundedRows, toDate)
    const saved = toDate.reduce((s, t) => s + t.amount, 0)
    const remaining = Math.max(0, reserveTarget - saved)

    // The declared plan (reserve_plan) wins over inferring a rate from the
    // last transfer — see schema.sql's reserve_plan comment: a user
    // announcing a new weekly amount should update the projection
    // immediately, not wait for the next actual transfer at that rate to
    // land and become "the most recent one." Falls back to the last
    // *positive* transfer (a reversal shouldn't reset the ongoing plan) if
    // no plan has ever been declared.
    const lastPositive = [...toDate].reverse().find(t => t.amount > 0)
    const currentWeeklyAmount = plan?.weekly_amount ?? lastPositive?.amount ?? null

    // Real running-balance projection — replaces the old naive "remaining
    // ÷ weekly amount" division, which ignored the Jones & Miller draws
    // entirely and so was always too optimistic once those started coming
    // out of this same account (see CLAUDE.md's "Declared weekly reserve
    // plan" section — the manual version of exactly this calculation).
    // Simulates every Monday deposit from the next Monday through
    // catchUpDate, interleaved chronologically with every reserve-funded
    // withdrawal due in that window, so the projected balance right before
    // the Dec 20 payment reflects what will actually be left after
    // servicing Jones & Miller along the way.
    let projectedBalanceAtCatchUp: number | null = null
    let onPaceForCatchUp: boolean | null = null
    let catchUpShortfall: number | null = null
    if (currentWeeklyAmount && catchUpDate && catchUpDate > asOfIso) {
      const deposits: { date: string, amount: number }[] = []
      for (let d = nextMonday(asOfIso); d <= catchUpDate; ) {
        if (d < catchUpDate) deposits.push({ date: d, amount: currentWeeklyAmount }) // a same-day deposit wouldn't arrive before the payment
        const next = new Date(`${d}T00:00:00Z`)
        next.setUTCDate(next.getUTCDate() + 7)
        d = next.toISOString().slice(0, 10)
      }
      // >= asOfIso, not >: a loan payment scheduled for today still draws
      // the account down today regardless of what moment reserveProgress()
      // happens to run at — found 2026-08-15 when this ran on a real
      // Jones/Miller payment date and silently ignored that day's own
      // $7,776.92 draw, since `saved` (from reserve_transfers) only ever
      // reflects deposits and has no way to already account for it.
      const withdrawals = reserveDraws
        .filter(r => r.payment_date >= asOfIso && r.payment_date < catchUpDate)
        .map(r => ({ date: r.payment_date, amount: -r.total_payment }))
      const events = [...deposits, ...withdrawals].sort((a, b) => a.date.localeCompare(b.date))
      projectedBalanceAtCatchUp = events.reduce((bal, e) => bal + e.amount, saved)
      onPaceForCatchUp = projectedBalanceAtCatchUp >= reserveTarget
      catchUpShortfall = Math.max(0, reserveTarget - projectedBalanceAtCatchUp)
    }

    // The year being funded: next year from December on, else this year (see yearPlan below).
    const planYear = Number(asOfIso.slice(0, 4)) + (asOfIso.slice(5, 7) === '12' ? 1 : 0)

    // ---- Sustaining the year after the catch-up ---------------------
    // The reserve's job doesn't end once the one-time catch-up clears —
    // every reserve-funded loan's ordinary monthly payment keeps drawing
    // from this same account well past it (through 2031, per
    // loan_schedule) — a gap CLAUDE.md's "Not yet done" list flagged
    // ("it doesn't project whether the reserve can keep sustaining Jones &
    // Miller's monthly payments indefinitely afterward"), closed here.
    // "sustainYear" is the year after the catch-up, then whichever year the plan card is funding
    // (this year, or next year from December on), so it keeps rolling forward by itself.
    let sustainability: {
      sustainYear: number
      catchUpYearOver: boolean
      totalDraws: number
      breakEvenWeeklyRate: number
      recommendedWeeklyRate: number
      bufferNeededForRecommendedRate: number
      projectedYearEndBalance: number | null
      surplusVsNeeded: number | null
      lowestBalanceBeforeYearEnd: number | null
      onTrack: boolean | null
      suggestedRemainderOfYearRate: number | null
      operatingCashFreedPerWeek: number | null
      operatingCashFreedTotal: number | null
      remainderOfYearWeeks: number
      minimumRemainingDeposits: number | null
      minimumDepositsBeforeCatchUp: number
      yearEndBufferNeeded: number
      weeksBeforeCatchUp: number
      throughYear: { rate: number, breakEven: number, lowestBalance: number, endBalance: number, endDate: string, weeks: number }
    } | null = null
    if (catchUpDate) {
      const sustainYear = Math.max(Number(catchUpDate.slice(0, 4)) + 1, planYear)
      const sustainStart = `${sustainYear}-01-01`
      const sustainEnd = `${sustainYear}-12-31`
      const sustainRows = reserveDraws.filter(r => r.payment_date >= sustainStart && r.payment_date <= sustainEnd)
      const totalDraws = sustainRows.reduce((s, r) => s + r.total_payment, 0)
      const mondayCount = mondaysThrough(sustainStart, sustainEnd).length
      const breakEvenWeeklyRate = mondayCount > 0 ? totalDraws / mondayCount : 0
      // Rounded up to the nearest $500 — a practical, round number with
      // real margin above bare break-even (which leaves zero room for a
      // late or skipped transfer), not the raw decimal.
      const recommendedWeeklyRate = Math.ceil(breakEvenWeeklyRate / 500) * 500
      const bufferNeededForRecommendedRate = totalDraws > 0
        ? minStartingBalanceToSustain(sustainStart, sustainEnd, recommendedWeeklyRate, sustainRows)
        : 0

      // Once the catch-up year is over there is no "before the catch-up" left to plan: the figures for it are
      // null, and on track means today's weekly amount never lets the reserve go below zero in sustainYear.
      const catchUpYearEnd = `${catchUpDate.slice(0, 4)}-12-31`
      const catchUpYearOver = catchUpYearEnd < asOfIso
      const yearEnd = catchUpYearOver ? sustainEnd : catchUpYearEnd
      let projectedYearEndBalance: number | null = null
      let lowestBalanceBeforeYearEnd: number | null = null
      let suggestedRemainderOfYearRate: number | null = null
      if (currentWeeklyAmount) {
        // "If nothing changes between now and year end" — continues the
        // CURRENT declared plan (not the recommended sustainYear rate)
        // through yearEnd, including the catch-up payment itself this
        // time (unlike projectedBalanceAtCatchUp above, which deliberately
        // stops just short of it) — the real balance actually carried
        // into sustainYear.
        const yearSim = simulateReserveBalance(saved, asOfIso, yearEnd, currentWeeklyAmount, reserveDraws)
        projectedYearEndBalance = yearSim.endBalance
        // The year-end balance alone can look fine while the account dips
        // negative in between (e.g. right after the Dec 20 payment, before
        // the next Monday deposit), so track the low point too.
        lowestBalanceBeforeYearEnd = yearSim.minBalance
        // The least that needs to keep moving into the reserve for the
        // rest of THIS year to still land at bufferNeededForRecommendedRate
        // by year end (while still safely covering the catch-up payment
        // along the way) — answers "how much of the current plan is more
        // than this obligation actually needs," which can go back to
        // operating cash instead.
      }
      // Independent of the declared plan: the least this year still needs,
      // given the real balance — also backs the Year-End Projection's
      // "cash still needed" card, which must fall as extra is transferred.
      if (!catchUpYearOver) suggestedRemainderOfYearRate = minWeeklyRateToReachTarget(saved, asOfIso, yearEnd, bufferNeededForRecommendedRate, reserveDraws)
      const surplusVsNeeded = projectedYearEndBalance !== null ? projectedYearEndBalance - (catchUpYearOver ? 0 : bufferNeededForRecommendedRate) : null
      const operatingCashFreedPerWeek = currentWeeklyAmount !== null && suggestedRemainderOfYearRate !== null
        ? currentWeeklyAmount - suggestedRemainderOfYearRate
        : null
      const remainderOfYearWeeks = mondaysThrough(asOfIso, yearEnd).length
      // Least total still to deposit, split into what it takes to clear every
      // payment through the catch-up and the extra to carry the sustainYear
      // buffer into January. Computed from totals, not rate x weeks: the flat
      // weekly rate that clears Dec 20 only has the weeks before it to work
      // with, so multiplying it by every remaining Monday overstated the need.
      const yearEndDraws = reserveDraws
        .filter(r => r.payment_date >= asOfIso && r.payment_date <= yearEnd)
        .sort((a, b) => a.payment_date.localeCompare(b.payment_date))
      let cumulativeDraws = 0
      let minimumDepositsBeforeCatchUp = 0
      for (const r of yearEndDraws) {
        cumulativeDraws += r.total_payment
        minimumDepositsBeforeCatchUp = Math.max(minimumDepositsBeforeCatchUp, cumulativeDraws - saved)
      }
      const minimumTotalDeposits = Math.max(minimumDepositsBeforeCatchUp, cumulativeDraws + bufferNeededForRecommendedRate - saved)
      const weeksBeforeCatchUp = mondaysThrough(asOfIso, catchUpDate).filter(d => d < catchUpDate).length

      // One flat weekly transfer from now through the end of sustainYear that never lets the reserve go below zero
      // (the real balance, every payment on its real date). Rounded UP to the nearest $500: rounding down
      // would leave the reserve short (2026-12-20).
      const throughBreakEven = minWeeklyRateToReachTarget(saved, asOfIso, sustainEnd, 0, reserveDraws)
      const throughRate = Math.ceil(throughBreakEven / 500) * 500
      const throughSim = simulateReserveBalance(saved, asOfIso, sustainEnd, throughRate, reserveDraws)

      sustainability = {
        sustainYear,
        catchUpYearOver,
        totalDraws,
        breakEvenWeeklyRate,
        recommendedWeeklyRate,
        bufferNeededForRecommendedRate,
        projectedYearEndBalance,
        surplusVsNeeded,
        lowestBalanceBeforeYearEnd,
        onTrack: surplusVsNeeded !== null ? surplusVsNeeded >= 0 && (lowestBalanceBeforeYearEnd ?? 0) >= 0 : null,
        suggestedRemainderOfYearRate,
        operatingCashFreedPerWeek,
        operatingCashFreedTotal: operatingCashFreedPerWeek !== null ? operatingCashFreedPerWeek * remainderOfYearWeeks : null,
        remainderOfYearWeeks,
        minimumRemainingDeposits: catchUpYearOver ? null : minimumTotalDeposits,
        minimumDepositsBeforeCatchUp,
        yearEndBufferNeeded: minimumTotalDeposits - minimumDepositsBeforeCatchUp,
        weeksBeforeCatchUp,
        throughYear: {
          rate: throughRate,
          breakEven: throughBreakEven,
          lowestBalance: throughSim.minBalance,
          endBalance: throughSim.endBalance,
          endDate: sustainEnd,
          weeks: mondaysThrough(asOfIso, sustainEnd).length
        }
      }
    }

    // ---- The year being funded (next year from December on, else this year; 2026-12-21) ----------
    // The reserve is a revolving balance, so the card frames it by the year's payments, not one savings target.
    const planStart = `${planYear}-01-01`
    const planEnd = `${planYear}-12-31`
    const r2c = (n: number) => Math.round(n * 100) / 100
    // Every reserve-funded payment due that year, except one already paid before it began (Jones' Jan 15, 2027).
    const planNeed = reserveFundedRows
      .filter(r => r.payment_date >= planStart && r.payment_date <= planEnd && !(r.withdrawn_on && r.withdrawn_on < planStart))
      .reduce((s, r) => s + r.total_payment, 0)
    const planOpening = asOfIso < planStart ? saved : toDate.filter(t => t.transfer_date < planStart).reduce((s, t) => s + t.amount, 0)
    const planDeposits = toDate.filter(t => t.transfer_date >= planStart && t.amount > 0).reduce((s, t) => s + t.amount, 0)
    const planRemainingPayments = reserveDraws.filter(r => r.payment_date >= planStart && r.payment_date <= planEnd).reduce((s, r) => s + r.total_payment, 0)
    const planStillToTransfer = Math.max(0, planRemainingPayments - saved)
    const planWeeks = mondaysThrough(asOfIso, planEnd).length
    const nextDrawDate = reserveDraws.map(r => r.payment_date).filter(d => d >= asOfIso).sort()[0] ?? null
    const nextDrawRows = nextDrawDate ? reserveDraws.filter(r => r.payment_date === nextDrawDate) : []
    const yearPlan = {
      year: planYear,
      need: r2c(planNeed),
      banked: r2c(planOpening + planDeposits),
      stillToTransfer: r2c(planStillToTransfer),
      weeks: planWeeks,
      avgWeeklyNeeded: planWeeks > 0 ? r2c(planStillToTransfer / planWeeks) : null,
      nextPayment: nextDrawDate ? { date: nextDrawDate, total: r2c(nextDrawRows.reduce((s, r) => s + r.total_payment, 0)), lenders: nextDrawRows.map(r => r.lender) } : null
    }

    return {
      plan: yearPlan,
      target: reserveTarget,
      saved,
      remaining,
      currentWeeklyAmount,
      catchUpDate,
      projectedBalanceAtCatchUp,
      onPaceForCatchUp,
      catchUpShortfall,
      complete: remaining <= 0,
      transfers: toDate.map((t, i) => ({
        id: t.id, date: t.transfer_date, amount: t.amount, note: t.note, source: t.source ?? 'manual',
        balance: Math.round(toDate.slice(0, i + 1).reduce((s, x) => s + x.amount, 0) * 100) / 100
      })),
      bankSync,
      sustainability
    }
  }
  // How much reserve was transferred (net) *within* the requested
  // month/year, for the Free Cash Flow subtraction below — distinct from
  // cumulative progress-to-date above.
  function reserveTransferredInRange(startIso: string, endIso: string) {
    return allTransfers
      .filter(t => t.transfer_date >= startIso && t.transfer_date <= endIso)
      .reduce((s, t) => s + t.amount, 0)
  }
  // Money moved into the reserve, leaving out the loan payments it then makes (the net figure above nets them off).
  const loanPaymentIds = loanPaymentTransferIds(reserveFundedRows, allTransfers)
  function movedToReserveInRange(startIso: string, endIso: string) {
    return allTransfers
      .filter(t => t.transfer_date >= startIso && t.transfer_date <= endIso && !loanPaymentIds.has(t.id))
      .reduce((s, t) => s + t.amount, 0)
  }

  // Net income + depreciation actuals from the real QBO-synced data, same
  // source the Budget tab uses — see server/api/budget/actuals.get.ts.
  function actualsFor(startIso: string, endIso: string) {
    const catRows = db.prepare(`
      SELECT a.category AS category, SUM(dli.amount) AS total
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE dli.date BETWEEN ? AND ?
      GROUP BY category
    `).all(startIso, endIso) as { category: string, total: number }[]
    const totals: Record<string, number> = { revenue: 0, cogs: 0, labor: 0, opex: 0, other_income: 0, other_expense: 0 }
    let hasData = false
    for (const r of catRows) { totals[r.category] = r.total; hasData = true }
    const netIncome = totals.revenue - totals.cogs - totals.labor - totals.opex + totals.other_income - totals.other_expense

    const depRow = db.prepare(`
      SELECT SUM(dli.amount) AS total
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.name = 'Depreciation' AND a.is_active = 1 AND dli.date BETWEEN ? AND ?
    `).get(startIso, endIso) as { total: number | null }
    const depreciation = depRow.total ?? 0

    // What QBO's own books actually show posted to 7020 Loan Interest —
    // deliberately not the same number as debtService.interest below
    // (loan_schedule's computed amortization figure). Spot-checked against
    // local data: actual 7020 already had real dollars posted in May/June
    // 2026, before any of these 10 loans' first payment dates — this
    // account evidently also carries interest from debt outside the scope
    // of this brief, so the P&L table column must show what's really
    // booked, not a number reconstructed from the schedule.
    const interestRow = db.prepare(`
      SELECT SUM(dli.amount) AS total
      FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.account_number = '7020' AND dli.date BETWEEN ? AND ?
    `).get(startIso, endIso) as { total: number | null }
    const actualLoanInterest = interestRow.total ?? 0

    // Each adjustment's own window intersected with the requested range —
    // e.g. requesting a range that starts after an adjustment's throughDate
    // (or ends before its fromDate) correctly contributes $0 rather than
    // querying an inverted date range.
    const nonCashAdjustments = PRE_OPENING_NONCASH_ADJUSTMENTS.map(adj => {
      const rangeStart = adj.fromDate && adj.fromDate > startIso ? adj.fromDate : startIso
      const rangeEnd = adj.throughDate && adj.throughDate < endIso ? adj.throughDate : endIso
      let amount = 0
      if (rangeStart <= rangeEnd) {
        const row = db.prepare(`
          SELECT SUM(dli.amount) AS total
          FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
          WHERE a.account_number = ? AND dli.date BETWEEN ? AND ?
        `).get(adj.accountNumber, rangeStart, rangeEnd) as { total: number | null }
        amount = row.total ?? 0
      }
      return { label: adj.label, amount }
    })
    const preOpeningNonCashAddBack = nonCashAdjustments.reduce((s, a) => s + a.amount, 0)

    return { hasData, netIncome, depreciation, actualLoanInterest, preOpeningNonCashAddBack, nonCashAdjustments, totals }
  }

  // Only SBA payments before SBA_VIA_RESERVE_FROM are paid directly from
  // operating cash — every other payment (reserveFundedRows, above) draws from the 1005 reserve
  // account, which is itself built up FROM operating cash via the reserve
  // transfers subtracted below. Subtracting those loans' principal/catch-up
  // interest AGAIN here would double-count the same cash outflow: once when
  // it left operating cash as a reserve transfer, again when it left the
  // reserve to pay the lender. Found 2026-08-16 after the user pointed out
  // the reserve transfers exist specifically TO cover these loan payments,
  // which made adding both to "profit needed" confusing — and, on
  // inspection, not just confusing but wrong once reserveFundedRows was
  // widened to all 9 private loans (was a much smaller double-count back
  // when only Jones/Miller drew from reserve). rows is still summarized in
  // full for display elsewhere (thisYear.debtService below, and
  // fullYearReserveFunded further down — both informational totals) — only
  // this subtraction is scoped to SBA.
  // Net Income plus the loan interest inside it that the reserve paid (not operating cash), less everything
  // moved into the reserve (its loan payments not netted off). Same arithmetic as the Cash Runway.
  // From 2027 (allFromReserve) that is all of 7020. In 2026 operating cash paid the SBA until October, so only
  // the reserve-funded rows' interest comes back, and money moved in = the reserve's net growth plus the
  // payments the schedule says it made (2026 restated 2027-01-01, see docs/claude-history.md). Two amounts make
  // the interest the reserve paid in 2026 differ from what 2026's profit carries for those loans:
  //   -10,491.67  catch-up interest on the 7 investor notes already expensed in Jun-Dec 2025 (accruals to 2352)
  //      +911.46  Miller's Nov and Dec 2026 interest, expensed but deferred, so no cash went out (2 x 455.73)
  const RESERVE_INTEREST_TIMING_2026 = -10491.67 + 911.46
  function movedIntoReserve(startIso: string, endIso: string) {
    if (allFromReserve) return movedToReserveInRange(startIso, endIso)
    const paidOut = reserveFundedRows
      .filter(r => { const d = r.withdrawn_on ?? r.payment_date; return d >= startIso && d <= endIso })
      .reduce((s, r) => s + r.total_payment, 0)
    return reserveTransferredInRange(startIso, endIso) + paidOut
  }
  function freeCashFlow(startIso: string, endIso: string, rows: LoanRow[]) {
    const actuals = actualsFor(startIso, endIso)
    const reserveTransfers = movedIntoReserve(startIso, endIso)
    const direct = summarizeDebtService(rows.filter(r => !isReserveFunded(r)))
    const reserveFunded = summarizeDebtService(rows.filter(isReserveFunded))
    const reserveInterest = allFromReserve
      ? actuals.actualLoanInterest
      : reserveFunded.interest + reserveFunded.catchUpInterest + RESERVE_INTEREST_TIMING_2026
    const freeCashFlow = actuals.netIncome + actuals.depreciation + actuals.preOpeningNonCashAddBack
      + reserveInterest
      - direct.principal - direct.catchUpInterest - reserveTransfers
    return {
      ...actuals,
      reserveTransfers,
      reserveInterest,
      principal: direct.principal,
      catchUpInterest: direct.catchUpInterest,
      reserveFundedPrincipal: reserveFunded.principal,
      reserveFundedCatchUpInterest: reserveFunded.catchUpInterest,
      freeCashFlow
    }
  }

  const yearDebtService = summarizeDebtService(yearRows)

  // ---- Year-end projection (budget as-is) --------------------------------
  // Backs the Year view's "profit needed to cover the loans" / "profit
  // projected" headline numbers. Deliberately the FULL calendar year
  // (uncapped at today), unlike yearRows/yearDebtService above (which stay
  // capped at today so they compare fairly against actual-to-date Net
  // Income) — this is a forward-looking target for the whole year, not a
  // to-date figure.
  const fullYearRows = allLoanRows.filter(r => r.payment_date >= yearStart && r.payment_date <= yearEndFull)

  const depBudgetRow = db.prepare(`
    SELECT SUM(bt.amount) AS total
    FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE a.name = 'Depreciation' AND a.is_active = 1 AND bt.year = ?
  `).get(year) as { total: number | null }
  const thisYearFreeCashFlow = freeCashFlow(yearStart, yearEnd, yearRows)
  // A finished year uses what was actually posted, so the coverage ratio and cash left after loans tie to the books.
  const budgetedDepreciationForYear = finished ? thisYearFreeCashFlow.depreciation : depBudgetRow.total ?? 0

  // Projected full-year loan interest expense (account 7020), for the
  // covenant's EBITDA add-back. Built month by month the same way the
  // client's projected Net Income is (hybridYearTotalsPastActual in
  // useBudgetData.ts): a closed month uses its real posted 7020 if that month
  // has synced at all, else its budget; the current and future months use
  // budget. EBITDA adds back the interest expense actually on the P&L, so
  // this is the real 7020 figure, not the loan_schedule's computed interest
  // (until 2026-10-19 the add-back was loan_schedule regular interest for the
  // scoped loans only, $21.5K, which left out the catch-up interest and any
  // other loan interest posted to 7020, roughly $80K for 2026 in total).
  const asOfMonth = firstOpenMonth(year, today)
  const interestActualByMonth = new Map((db.prepare(`
    SELECT CAST(strftime('%m', dli.date) AS INTEGER) AS month, SUM(dli.amount) AS total
    FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.account_number = '7020' AND strftime('%Y', dli.date) = ?
    GROUP BY month
  `).all(String(year)) as { month: number, total: number }[]).map(r => [r.month, r.total]))
  const monthsWithActuals = new Set((db.prepare(`
    SELECT DISTINCT CAST(strftime('%m', date) AS INTEGER) AS month
    FROM daily_line_items WHERE strftime('%Y', date) = ?
  `).all(String(year)) as { month: number }[]).map(r => r.month))
  const interestBudgetByMonth = new Map((db.prepare(`
    SELECT bt.month AS month, SUM(bt.amount) AS total
    FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE a.account_number = '7020' AND a.is_active = 1 AND bt.year = ?
    GROUP BY bt.month
  `).all(year) as { month: number, total: number }[]).map(r => [r.month, r.total]))
  let loanInterestExpenseForYear = 0
  for (let m = 1; m <= 12; m++) {
    loanInterestExpenseForYear += m < asOfMonth && monthsWithActuals.has(m)
      ? (interestActualByMonth.get(m) ?? 0)
      : (interestBudgetByMonth.get(m) ?? 0)
  }

  // Reserve transfers for the full year: actual net transfers already made
  // (through today) plus every remaining Monday through Dec 31 at the
  // currently-declared weekly plan — same fallback reserveProgress() uses
  // (last real positive transfer) if no plan has ever been declared.
  const savedInYearToDate = movedIntoReserve(yearStart, yearEnd)
  const lastPositiveTransfer = [...allTransfers].reverse().find(t => t.amount > 0)
  const currentWeeklyAmountForProjection = plan?.weekly_amount ?? lastPositiveTransfer?.amount ?? 0
  let remainingMondaysInYear = 0
  for (let d = nextMonday(today); d <= yearEndFull; ) {
    if (d > today) remainingMondaysInYear++ // nextMonday(today) returns today itself when today's a Monday — already covered by savedInYearToDate, so don't double-count it
    const next = new Date(`${d}T00:00:00Z`)
    next.setUTCDate(next.getUTCDate() + 7)
    d = next.toISOString().slice(0, 10)
  }
  const reserveTransfersProjectedForYear = savedInYearToDate + remainingMondaysInYear * currentWeeklyAmountForProjection

  // Net Income needed for full-year Free Cash Flow to hit $0 — i.e. profit
  // needed to cover what the P&L doesn't show. Only SBA's principal is
  // added directly (see the freeCashFlow() comment above for why the other
  // 9 loans' principal/catch-up interest isn't also added here — it's
  // already inside reserveTransfersProjectedForYear). Loan interest itself
  // is already netted into Net Income and so doesn't need a separate check.
  const fullYearDirect = summarizeDebtService(fullYearRows.filter(r => !isReserveFunded(r)))
  const fullYearReserveFunded = summarizeDebtService(fullYearRows.filter(isReserveFunded))

  // Cash the loans take that never appears on the P&L (principal and
  // catch-up interest paid directly, plus every reserve transfer) — a cash
  // figure, not a profit one. Net Income needed is this minus the non-cash
  // add-backs (depreciation and the pre-opening reclass entries, already
  // deducted inside Net Income but not real current-period cash), the same
  // adjustments freeCashFlow() applies, so the target and the Free Cash Flow
  // table above it can't disagree.
  const loanCashNeededForYear = fullYearDirect.principal + fullYearDirect.catchUpInterest + reserveTransfersProjectedForYear
  // Forward-looking slice of the same cash: SBA principal/catch-up still
  // scheduled after today (same "<= today counts as paid" cutoff yearRows
  // uses) plus the remaining Monday transfers at the declared weekly plan.
  const sbaRemaining = summarizeDebtService(fullYearRows.filter(r => !isReserveFunded(r) && r.payment_date > today))
  // What the declared plan would move (Mondays left × weekly amount) vs. the
  // least the reserve actually still needs given its real balance — the
  // card shows the latter, so transferring extra now lowers it. Falls back
  // to the plan if the reserve simulation isn't available.
  const plannedRemainingTransfers = remainingMondaysInYear * currentWeeklyAmountForProjection
  const reserveState = reserveProgress(today)
  const minimumRemainingDeposits = reserveState.sustainability?.minimumRemainingDeposits ?? null
  // Once the catch-up year is over: this year's payments still to leave the reserve, less what is in it.
  const reservePaymentsLeft = rowsNotYetWithdrawn(reserveFundedRows, allTransfers.filter(t => t.transfer_date <= today))
    .filter(r => r.payment_date >= yearStart && r.payment_date <= yearEndFull)
    .reduce((s, r) => s + r.total_payment, 0)
  const remainingTransfers = finished ? 0 : minimumRemainingDeposits ?? Math.max(0, reservePaymentsLeft - reserveState.saved)
  const remainingLoanCashNeededForYear = sbaRemaining.principal + sbaRemaining.catchUpInterest + remainingTransfers
  // The transfers cover interest too, and interest is already inside Net Income, so the reserve's share comes off here.
  // From 2027 it follows the year's scheduled loan payments, not the weekly transfer plan (Kit, 2027-01-01).
  const breakevenNetIncomeForYear = (allFromReserve
    ? fullYearReserveFunded.totalCashOut - loanInterestExpenseForYear
    : loanCashNeededForYear - (fullYearReserveFunded.interest + fullYearReserveFunded.catchUpInterest + RESERVE_INTEREST_TIMING_2026))
    - budgetedDepreciationForYear - thisYearFreeCashFlow.preOpeningNonCashAddBack

  // ---- Eastern Bank DSCR covenant (informational only — see CLAUDE.md's
  // "Debt Service Coverage Ratio covenant tracking" section) ---------------
  // Per the Loan Agreement (§5.24): "1.25x Minimum Debt Service Coverage,
  // tested annually, beginning Fiscal Year End 2026, measured as Earnings
  // Before Interest, Depreciation, and Amortization (EBITDA) divided by the
  // sum of all annual principal and interest payments." One thing this app
  // cannot confirm from the loan documents alone, surfaced explicitly to
  // the user rather than silently assumed: whether "all annual principal
  // and interest payments" means just the Eastern Bank SBA loan or all 10
  // loans including the 9 subordinated investor notes — this computes it
  // against ALL 10 (fullYearRows, unfiltered by loan_key), the more
  // conservative (larger-denominator) reading, per the user's own explicit
  // choice 2026-09-26. Deliberately does NOT adjust EBITDA for the
  // pre-opening reclass entries (PRE_OPENING_NONCASH_ADJUSTMENTS above) —
  // considered and removed 2026-09-28 at the user's own call: EBITDA's own
  // definition only adds back Interest/Depreciation/Amortization, not
  // rent/insurance/serviceware expense, and a reclass-adjusted ratio isn't
  // relevant to what Eastern Bank will actually see.
  const fullYearAllLoans = summarizeDebtService(fullYearRows)
  const covenant = {
    minimumRatio: 1.25,
    testYear: year,
    debtScopeAssumption:
      'Assumes "the sum of all annual principal and interest payments" covers all 10 loans (the $500K Eastern Bank SBA loan plus the 9 subordinated investor notes), not just the SBA loan itself — Eastern Bank has not confirmed this in writing. See CLAUDE.md.',
    annualDebtService: {
      principal: fullYearAllLoans.principal,
      interest: fullYearAllLoans.interest,
      catchUpInterest: fullYearAllLoans.catchUpInterest,
      total: fullYearAllLoans.totalCashOut
    },
    // Inputs for the client's full-year projected EBITDA (which also needs
    // projectedNetIncomeForYear, computed client-side the same way the
    // Year-End Projection section above already does — see cashflow.vue).
    // The interest add-back is the year's real loan interest expense on the
    // P&L (loanInterestExpenseForYear above), as a standard EBITDA would
    // compute it, regardless of which loans the denominator counts.
    fullYearProjectionInputs: {
      loanInterestExpenseForYear,
      budgetedDepreciationForYear
    }
  }

  // 52-paycheck adjustment (Kit, 2026-12-07): payroll posts weekly on cash basis, so a year
  // with a 53rd paycheck (2026: Jan 1, 2027's holiday payday lands Dec 31) carries an extra week
  // of wages. The covenant card shows a second reading with the extra paychecks taken out, for the
  // conversation with the bank; the official reading is unchanged. One paycheck = December's
  // paycheck-driven labor (every leaf labor account except pay_type 'flat', i.e. monthly benefits)
  // ÷ December's paydays, using December's actuals once it has closed and synced, else its budget
  // (the same month-by-month rule as the projected Net Income).
  const paychecksInYear = countPaydays(new Date(year, 0, 1), new Date(year, 11, 31))
  const extraPaychecks = Math.max(0, paychecksInYear - 52)
  let extraPaycheckLabor = 0
  if (extraPaychecks > 0) {
    const decPaydays = paydaysInMonth(year, 12)
    const paycheckAccounts = `a.category = 'labor'
      AND a.id NOT IN (SELECT parent_account_id FROM accounts WHERE parent_account_id IS NOT NULL)
      AND a.id NOT IN (SELECT account_id FROM labor_position_settings WHERE pay_type = 'flat')`
    const decLabor = asOfMonth > 12 && monthsWithActuals.has(12)
      ? (db.prepare(`SELECT SUM(dli.amount) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
          WHERE ${paycheckAccounts} AND dli.date BETWEEN ? AND ?`).get(`${year}-12-01`, `${year}-12-31`) as { t: number | null }).t ?? 0
      : (db.prepare(`SELECT SUM(bt.amount) AS t FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
          WHERE ${paycheckAccounts} AND bt.year = ? AND bt.month = 12`).get(year) as { t: number | null }).t ?? 0
    extraPaycheckLabor = decPaydays > 0 ? Math.round(decLabor / decPaydays) * extraPaychecks : 0
  }

  // Second, narrower view of the same covenant (user's call 2026-10-06):
  // only the SBA, Chen, Savage, Schaefer, Gilreath and Mis loans — the other
  // investor notes (Jones, Miller, Price, Reid) are outside this calculation's
  // scope. Same EBITDA inputs (including the full P&L interest add-back);
  // only the debt-service denominator narrows.
  const COVENANT_SCOPED_LOAN_KEYS = new Set(['sba', 'chen', 'savage', 'schaefer', 'gilreath', 'mis'])
  const scopedYear = summarizeDebtService(fullYearRows.filter(r => COVENANT_SCOPED_LOAN_KEYS.has(r.loan_key)))
  const covenantScoped = {
    minimumRatio: covenant.minimumRatio,
    testYear: year,
    debtScopeAssumption:
      'Counts only the SBA, Chen, Savage, Schaefer, Gilreath, and Mis loans — the other investor notes (Jones, Miller, Price, Reid) are outside the scope of this calculation, per the owner\'s determination.',
    annualDebtService: {
      principal: scopedYear.principal,
      interest: scopedYear.interest,
      catchUpInterest: scopedYear.catchUpInterest,
      total: scopedYear.totalCashOut
    },
    fullYearProjectionInputs: {
      loanInterestExpenseForYear,
      budgetedDepreciationForYear
    },
    paychecks: { inYear: paychecksInYear, extra: extraPaychecks, extraLabor: extraPaycheckLabor }
  }

  // A reserve-funded payment already in the register (paid early, or catch-up + installment in one withdrawal)
  // is no longer upcoming (2026-12-20).
  const stillToLeave = new Set(rowsNotYetWithdrawn(reserveFundedRows, allTransfers.filter(t => t.transfer_date <= today)))
  const upcomingSorted = allLoanRows
    .filter(r => r.payment_date >= today && (!isReserveFunded(r) || stillToLeave.has(r)))
    .sort((a, b) => a.payment_date.localeCompare(b.payment_date))
  const in45 = new Date(`${today}T00:00:00Z`)
  in45.setUTCDate(in45.getUTCDate() + 45)
  const next45End = in45.toISOString().slice(0, 10)
  const toPayment = (r: LoanRow) => ({ loanKey: r.loan_key, lender: r.lender, date: r.payment_date, type: r.payment_type, interest: r.interest, principal: r.principal, total: r.total_payment })

  return {
    year,
    finished,
    allFromReserve,
    thisYear: {
      debtService: yearDebtService,
      freeCashFlow: thisYearFreeCashFlow
    },
    yearProjection: {
      principal: fullYearDirect.principal,
      catchUpInterest: fullYearDirect.catchUpInterest,
      reserveFundedPrincipal: fullYearReserveFunded.principal,
      reserveFundedCatchUpInterest: fullYearReserveFunded.catchUpInterest,
      depreciation: budgetedDepreciationForYear,
      reserveTransfers: reserveTransfersProjectedForYear,
      preOpeningNonCashAddBack: thisYearFreeCashFlow.preOpeningNonCashAddBack,
      loanCashNeeded: loanCashNeededForYear,
      remainingLoanCashNeeded: remainingLoanCashNeededForYear,
      remainingSbaPrincipal: sbaRemaining.principal + sbaRemaining.catchUpInterest,
      remainingTransfers,
      reservePaymentsLeft,
      remainingTransferCount: reserveState.sustainability?.remainderOfYearWeeks ?? remainingMondaysInYear,
      minimumWeeklyTransfer: reserveState.sustainability && reserveState.sustainability.weeksBeforeCatchUp > 0
        ? reserveState.sustainability.minimumDepositsBeforeCatchUp / reserveState.sustainability.weeksBeforeCatchUp
        : null,
      minimumDepositsBeforeCatchUp: reserveState.sustainability?.minimumDepositsBeforeCatchUp ?? null,
      yearEndBufferNeeded: reserveState.sustainability?.yearEndBufferNeeded ?? null,
      weeksBeforeCatchUp: reserveState.sustainability?.weeksBeforeCatchUp ?? null,
      plannedRemainingTransfers,
      weeklyTransferAmount: currentWeeklyAmountForProjection,
      breakevenNetIncome: breakevenNetIncomeForYear,
      // Gift card cash: net of cards sold minus redeemed since the tracking
      // start (redemptions are P&L revenue with no new cash). A pure cushion;
      // never part of breakeven, Net Income, FCF or the covenant.
      giftCardCushion: giftCards?.net ?? 0,
      giftCards,
      giftCardsToDate,
      // December gift card sales still expected (estimate; null outside Nov 1 - Dec 30 or without history).
      giftCardDecemberEstimate
    },
    covenant,
    covenantScoped,
    reserve: reserveState,
    // Next 45 days only.
    upcomingPayments: upcomingSorted.filter(r => r.payment_date <= next45End).map(toPayment)
  }
}
