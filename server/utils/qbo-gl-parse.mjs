// Pure QBO GeneralLedger-report-JSON transform (no imports, plain JS, same
// reasoning as qbo-pl-parse.mjs). Used for the gift card liability account
// (2440): every posting line to the account is one Data row; columns are
// found by their MetaData ColKey, never by position, because QBO orders
// them by the `columns` request param and may add or drop some.
//
// Returns per-date totals: credits (cards sold, the liability goes up) and
// debits (cards redeemed, it goes down). Rows without a real yyyy-mm-dd
// tx_date ("Beginning Balance", totals) are skipped. If a report comes back
// without debit/credit columns, falls back to the signed amount column
// (positive = credit for a liability account).

function colKeys(report) {
  const cols = report?.Columns?.Column ?? []
  // Production (2026-11-15) names GeneralLedger columns only in ColType (no
  // MetaData), and returns Debit + a signed Amount but no Credit column even
  // when credt_amt is requested: the amount fallback below handles that.
  return cols.map(c => (c.MetaData ?? []).find(m => m.Name === 'ColKey')?.Value ?? c.ColType ?? null)
}

function collectDataRows(rows, out) {
  for (const row of rows ?? []) {
    if (row.type === 'Section' || row.Rows) collectDataRows(row.Rows?.Row, out)
    if (row.ColData && row.type !== 'Section') out.push(row.ColData)
  }
  return out
}

const num = (v) => {
  if (v === undefined || v === null || v === '') return 0
  const n = Number(String(v).replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

export function generalLedgerToDailyActivity(report) {
  const keys = colKeys(report)
  const idx = (k) => keys.indexOf(k)
  const dateIdx = idx('tx_date')
  const debitIdx = idx('debt_amt')
  const creditIdx = idx('credt_amt')
  const amountIdx = ['subt_nat_amount', 'nat_amount', 'amount'].map(idx).find(i => i >= 0) ?? -1
  if (dateIdx < 0) throw new Error(`GeneralLedger report has no tx_date column (columns: ${keys.join(', ')})`)
  if ((debitIdx < 0 || creditIdx < 0) && amountIdx < 0) {
    throw new Error(`GeneralLedger report has neither debit/credit nor amount columns (columns: ${keys.join(', ')})`)
  }

  const byDate = new Map()
  for (const cols of collectDataRows(report?.Rows?.Row, [])) {
    const date = cols[dateIdx]?.value
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) continue
    let credit, debit
    if (debitIdx >= 0 && creditIdx >= 0) {
      credit = num(cols[creditIdx]?.value)
      debit = num(cols[debitIdx]?.value)
    } else {
      const a = num(cols[amountIdx]?.value)
      credit = a > 0 ? a : 0
      debit = a < 0 ? -a : 0
    }
    if (credit === 0 && debit === 0) continue
    const d = byDate.get(date) ?? { date, credits: 0, debits: 0, lines: 0 }
    d.credits += credit
    d.debits += debit
    d.lines++
    byDate.set(date, d)
  }
  return [...byDate.values()]
    .map(d => ({ ...d, credits: Math.round(d.credits * 100) / 100, debits: Math.round(d.debits * 100) / 100 }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

// Comped gift cards (added 2026-12-11). Toast's nightly JE credits 2440 for the full face value of every card
// issued, including cards given away free (press, media), and offsets the free part with a debit to 4910
// Discounts & Comps. The cushion counts only cards that brought in cash, so the sync also reads 4910 and
// totals, per day, the debits whose memo says comped gift cards (MarginEdge mapping "GC: Comped", memo
// "Comped gift cards (press/media)"). A memo must mention both "comp" and "gift".
export const COMPED_GIFT_CARD_MEMO = /(?=.*comp)(?=.*gift)/i

export function generalLedgerCompedGiftCards(report, memoPattern = COMPED_GIFT_CARD_MEMO) {
  const keys = colKeys(report)
  const idx = (k) => keys.indexOf(k)
  const dateIdx = idx('tx_date')
  const memoIdx = idx('memo')
  const debitIdx = idx('debt_amt')
  const creditIdx = idx('credt_amt')
  const amountIdx = ['subt_nat_amount', 'nat_amount', 'amount'].map(idx).find(i => i >= 0) ?? -1
  if (dateIdx < 0 || memoIdx < 0) throw new Error(`GeneralLedger report has no tx_date/memo column (columns: ${keys.join(', ')})`)
  if (debitIdx < 0 && amountIdx < 0) throw new Error(`GeneralLedger report has no debit or amount column (columns: ${keys.join(', ')})`)

  const byDate = new Map()
  for (const cols of collectDataRows(report?.Rows?.Row, [])) {
    const date = cols[dateIdx]?.value
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) continue
    if (!memoPattern.test(cols[memoIdx]?.value ?? '')) continue
    // 4910 is a contra-income account: a debit is a discount. Prefer the debit column; else the signed amount
    // (positive = debit for an income-type account in QBO's natural sign is not guaranteed, so use it only as a fallback).
    let debit
    if (debitIdx >= 0) debit = num(cols[debitIdx]?.value) - (creditIdx >= 0 ? num(cols[creditIdx]?.value) : 0)
    else debit = num(cols[amountIdx]?.value)
    if (debit === 0) continue
    byDate.set(date, (byDate.get(date) ?? 0) + debit)
  }
  return [...byDate.entries()]
    .map(([date, comped]) => ({ date, comped: Math.round(comped * 100) / 100 }))
    .sort((a, b) => a.date.localeCompare(b.date))
}
