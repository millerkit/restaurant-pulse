// Month-by-month operating cash runway for Cash & Loans (Kit, 2026-12-15). Pure math, no Vue/Nuxt
// imports, so it can be checked on its own.
//
// Starts from the operating checking balance the owners enter (the app has no feed for that account)
// and walks forward month by month:
//   + profit          the P&L is cash basis, so net income ≈ cash. The current month counts only what is
//                     still to come (month-end projection − actual so far); later months are budget.
//   + loan interest   account 7020 is inside net income but paid from the Loan Reserve, not this account.
//   − reserve moves   the weekly transfer into the Loan Reserve, one per Monday after the balance date.
//   + gift card cash  cards sold − comped − redeemed (redemptions are revenue that brought no cash).
//   ± one-off items   the Mass Ave sale, an owner contribution, a grant not in the budget.
// Month-end balances only: a payroll week inside a month can dip lower.

export type RunwayMonthInput = {
  year: number
  month: number
  profit: number
  interest: number
  giftCards: number
  giftCardSource: 'estimate' | 'last-year' | 'none'
}
export type RunwayItem = { id?: number, month: string, label: string, amount: number }
export type RunwayRow = RunwayMonthInput & {
  key: string
  transferCount: number
  transfers: number
  items: RunwayItem[]
  itemsTotal: number
  change: number
  endBalance: number
}
export type CashRunway = {
  rows: RunwayRow[]
  lowest: { key: string, balance: number } | null
  endBalance: number
}

export const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`

// Mondays strictly after afterIso, within the given month (a transfer on the balance date is already in it).
export function mondaysInMonthAfter(year: number, month: number, afterIso: string): number {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  let n = 0
  for (let day = 1; day <= last; day++) {
    const d = new Date(Date.UTC(year, month - 1, day))
    if (d.getUTCDay() === 1 && d.toISOString().slice(0, 10) > afterIso) n++
  }
  return n
}

export function buildCashRunway(args: {
  startIso: string
  startBalance: number
  months: RunwayMonthInput[]
  weeklyTransfer: number
  items: RunwayItem[]
}): CashRunway {
  let balance = args.startBalance
  let lowest: CashRunway['lowest'] = null
  const rows: RunwayRow[] = []
  for (const m of args.months) {
    const key = monthKey(m.year, m.month)
    const transferCount = mondaysInMonthAfter(m.year, m.month, args.startIso)
    const transfers = transferCount * args.weeklyTransfer
    const items = args.items.filter(i => i.month === key)
    const itemsTotal = items.reduce((s, i) => s + i.amount, 0)
    const change = m.profit + m.interest - transfers + m.giftCards + itemsTotal
    balance += change
    rows.push({ ...m, key, transferCount, transfers, items, itemsTotal, change, endBalance: balance })
    if (!lowest || balance < lowest.balance) lowest = { key, balance }
  }
  return { rows, lowest, endBalance: balance }
}
