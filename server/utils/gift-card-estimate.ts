// December gift card sales estimate (added 2026-12-01). Gift card sales spike in December (3-11x November
// every year 2021-2025 on QBO 2440), and the Cash & Loans cushion only counts what has synced, so this
// estimates what December will still add. Pure function over gift_card_activity rows (no db access) so the
// math can be checked on its own.
//
//   December sales    = last December's sales x growth, where growth = cards sold Sep 1 → the last synced
//                       day this year ÷ the same days last year (clamped to GROWTH_MIN..GROWTH_MAX).
//                       Last December's level (growth 1) is the low case.
//   Pace (2026-12-09)  = once December starts, December sold so far ÷ the share of last December that had sold by
//                       the same day (last December's curve). The final estimate blends it with the growth estimate,
//                       weighted by the square root of that share (2026-12-10; 13% sold → 36% pace, 58% → 76%), so pace counts early without owning a lumpy start.
//   December redeemed = average daily redemptions over the same window x 31 (December usually runs lower,
//                       so this leans cautious).
//   Still to come     = whatever of those December hasn't already synced: sold is the estimate less December
//                       sold so far; redemptions scale with the December days left.
// Shown only from Nov 1 until the last day of December has synced. It is an estimate: like the cushion
// itself it never touches Net Income, breakeven, Free Cash Flow or the covenant.

export const GIFT_CARD_GROWTH_MIN = 0.5
export const GIFT_CARD_GROWTH_MAX = 3
// The comparison window starts here each year (month-day).
const WINDOW_START_MMDD = '09-01'
// Below this share of last December sold by today, the curve is too thin to extrapolate from.
const PACE_MIN_SHARE = 0.05

export type GiftCardDay = { date: string, sold: number, redeemed: number }

export type DecemberGiftCardEstimate = {
  year: number
  windowStart: string
  windowEnd: string
  soldThisYear: number
  soldLastYear: number
  growth: number
  growthClamped: boolean
  lastDecemberSold: number
  decemberBeforeSold: number | null
  growthEstimate: number
  paceEstimate: number | null
  // Share of last December already sold by this date, and the weight the pace estimate got in the blend.
  lastYearShare: number | null
  paceWeight: number
  estimatedSold: number
  estimatedRedeemed: number
  decemberSoldSoFar: number
  decemberRedeemedSoFar: number
  decemberDaysLeft: number
  remainingSold: number
  remainingRedeemed: number
  remainingNet: number
  lowRemainingNet: number
}

const r2 = (n: number) => Math.round(n * 100) / 100
function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}
function sum(days: GiftCardDay[], from: string, to: string, key: 'sold' | 'redeemed') {
  let t = 0
  for (const d of days) if (d.date >= from && d.date <= to) t += d[key]
  return t
}

export function estimateDecemberGiftCards(days: GiftCardDay[], throughDate: string): DecemberGiftCardEstimate | null {
  const year = Number(throughDate.slice(0, 4))
  const mmdd = throughDate.slice(5)
  // Only during the season: Nov 1 through Dec 30 (on Dec 31 synced, December is fully real).
  if (mmdd < '11-01' || mmdd >= '12-31') return null

  const lastDecemberSold = sum(days, `${year - 1}-12-01`, `${year - 1}-12-31`, 'sold')
  if (lastDecemberSold <= 0) return null
  const beforeSold = sum(days, `${year - 2}-12-01`, `${year - 2}-12-31`, 'sold')

  // Compare Sep 1 → the day before December (or the last synced day if still in November).
  const windowStart = `${year}-${WINDOW_START_MMDD}`
  const windowEnd = throughDate < `${year}-12-01` ? throughDate : `${year}-11-30`
  const lastYearEnd = `${year - 1}${windowEnd.slice(4)}`
  const soldThisYear = sum(days, windowStart, windowEnd, 'sold')
  const soldLastYear = sum(days, `${year - 1}-${WINDOW_START_MMDD}`, lastYearEnd, 'sold')
  const rawGrowth = soldLastYear > 0 ? soldThisYear / soldLastYear : 1
  const growth = Math.min(GIFT_CARD_GROWTH_MAX, Math.max(GIFT_CARD_GROWTH_MIN, rawGrowth))

  const windowDays = daysBetween(windowStart, windowEnd) + 1
  const growthEstimate = lastDecemberSold * growth
  const estimatedRedeemed = (sum(days, windowStart, windowEnd, 'redeemed') / windowDays) * 31

  const inDecember = throughDate >= `${year}-12-01`
  const decemberSoldSoFar = inDecember ? sum(days, `${year}-12-01`, throughDate, 'sold') : 0
  const decemberRedeemedSoFar = inDecember ? sum(days, `${year}-12-01`, throughDate, 'redeemed') : 0
  const decemberDaysLeft = inDecember ? daysBetween(throughDate, `${year}-12-31`) : 31

  // Pace: only once December has begun and last December had enough sold by this date to be a usable curve.
  let paceEstimate: number | null = null
  let lastYearShare: number | null = null
  let paceWeight = 0
  if (inDecember) {
    const lastYearSoFar = sum(days, `${year - 1}-12-01`, `${year - 1}-${throughDate.slice(5)}`, 'sold')
    lastYearShare = lastYearSoFar / lastDecemberSold
    if (lastYearShare >= PACE_MIN_SHARE) {
      paceEstimate = Math.min(lastDecemberSold * GIFT_CARD_GROWTH_MAX, decemberSoldSoFar / lastYearShare)
      paceWeight = Math.sqrt(Math.min(1, lastYearShare))
    }
  }
  const blended = paceEstimate === null ? growthEstimate : paceWeight * paceEstimate + (1 - paceWeight) * growthEstimate
  // Never below what has already sold.
  const estimatedSold = Math.max(blended, decemberSoldSoFar)

  const remainingSold = Math.max(0, estimatedSold - decemberSoldSoFar)
  const remainingRedeemed = estimatedRedeemed * decemberDaysLeft / 31
  const lowRemainingSold = Math.max(0, lastDecemberSold - decemberSoldSoFar)

  return {
    year,
    windowStart,
    windowEnd,
    soldThisYear: r2(soldThisYear),
    soldLastYear: r2(soldLastYear),
    growth: Math.round(growth * 100) / 100,
    growthClamped: growth !== rawGrowth,
    lastDecemberSold: r2(lastDecemberSold),
    decemberBeforeSold: beforeSold > 0 ? r2(beforeSold) : null,
    growthEstimate: r2(growthEstimate),
    paceEstimate: paceEstimate === null ? null : r2(paceEstimate),
    lastYearShare: lastYearShare === null ? null : Math.round(lastYearShare * 1000) / 1000,
    paceWeight: Math.round(paceWeight * 1000) / 1000,
    estimatedSold: r2(estimatedSold),
    estimatedRedeemed: r2(estimatedRedeemed),
    decemberSoldSoFar: r2(decemberSoldSoFar),
    decemberRedeemedSoFar: r2(decemberRedeemedSoFar),
    decemberDaysLeft,
    remainingSold: r2(remainingSold),
    remainingRedeemed: r2(remainingRedeemed),
    remainingNet: r2(remainingSold - remainingRedeemed),
    lowRemainingNet: r2(lowRemainingSold - remainingRedeemed)
  }
}
