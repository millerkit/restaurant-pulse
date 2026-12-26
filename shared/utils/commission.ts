// Events Manager commission (2026-12-26, Kit): budgeted from the Sales Plan's dated special nights.
//
//   - on-site event (ticketed dinner): 3% of event revenue (ticket sales; drinks are entered as
//     that night's dine-in, so they're left out)
//   - buyout: 5% of the buyout price entered, i.e. the guaranteed minimum the customer agreed to
//     (purchases above it earn nothing)
//   - off-site event / catering: 5% of event revenue (food and drink)
//   - Tasting Collective (dated as buyouts, recognised by the night's note), closures: none.
//     Large parties aren't special nights, so they never appear.
//
// Figures are entered without tax, fees, service charges or tips. Paid with the Friday paycheck
// after the event's Mon-Sun week (the Dec 8 and 10, 2026 buyouts posted on Dec 18).
import { paydayForFriday } from './labor-model'

export const COMMISSION_ACCOUNT = '6001' // QuickBooks "Commission"
// The Events Manager's first day: earlier nights earn no commission.
export const COMMISSION_START = '2026-11-24'
export const TICKETED_RATE = 0.03
export const BUYOUT_RATE = 0.05
export const CATERING_RATE = 0.05

export type CommissionNight = { date: string, kind: string, expectedRevenue: number, eventRevenue: number, note: string | null }

export function commissionFor(night: CommissionNight): number {
  if (night.date < COMMISSION_START || /tasting collective/i.test(night.note ?? '')) return 0
  const amount = night.kind === 'buyout' ? BUYOUT_RATE * night.expectedRevenue
    : night.kind === 'event' ? TICKETED_RATE * night.eventRevenue
      : night.kind === 'offsite' || night.kind === 'catering' ? CATERING_RATE * night.eventRevenue
        : 0
  return Math.round(amount * 100) / 100
}

// The date (YYYY-MM-DD) the commission on a night is paid: the Friday after its Mon-Sun week,
// moved to Thursday when that Friday is a bank holiday.
export function commissionPayDate(nightDate: string): string {
  const [y, m, d] = nightDate.split('-').map(Number) as [number, number, number]
  const night = new Date(y, m - 1, d)
  const daysSinceMonday = (night.getDay() + 6) % 7
  const payday = paydayForFriday(new Date(y, m - 1, d - daysSinceMonday + 11))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${payday.getFullYear()}-${pad(payday.getMonth() + 1)}-${pad(payday.getDate())}`
}

// Commission paid in each month of `year` (index 0 = January). Pass nights from December of the
// year before, whose commission can land in January.
export function commissionByPayMonth(nights: CommissionNight[], year: number): number[] {
  const months = Array(12).fill(0) as number[]
  for (const n of nights) {
    const paid = commissionPayDate(n.date)
    if (Number(paid.slice(0, 4)) === year) months[Number(paid.slice(5, 7)) - 1]! += commissionFor(n)
  }
  return months.map(v => Math.round(v * 100) / 100)
}
