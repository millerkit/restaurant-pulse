// Nights page booking pace (server/utils/booking-pace.ts) plus any dated special night (buyout,
// closure, off-site, event) on each of those nights. `?nights=14` (default 7) sets how many
// upcoming operating nights come back.
import { computeBookingPace } from '../utils/booking-pace'
import { loadPlannedNights } from '../utils/special-nights'

export default defineEventHandler((event) => {
  const db = useDb()
  const requested = Number(getQuery(event).nights)
  const pace = computeBookingPace(db, { nights: Number.isFinite(requested) && requested > 0 ? requested : 7 })
  if (!pace.available) return pace
  const first = pace.nights[0]?.date ?? ''
  const last = pace.nights[pace.nights.length - 1]?.date ?? ''
  const special = loadPlannedNights(db, first, last)
  return { ...pace, nights: pace.nights.map(n => ({ ...n, special: special.get(n.date) ?? null })) }
})
