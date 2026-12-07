// Pulls a business date's covers (guest count) and labor hours from Toast
// POS and upserts into daily_toast_metrics. See schema.sql for why these
// two specific fields were chosen (order-level numberOfGuests, not the
// check-level field which came back null on every check in a live
// spot-check; regularHours + overtimeHours from Toast's own time-entry
// computation, not a manual clock-in/out diff).

import { aggregateServerSales, isChefsCounterOrder } from './toast-server-sales.mjs'
import { aggregateItemSales } from './toast-item-sales.mjs'

interface ToastCredentials {
  apiHostname: string
  clientId: string
  clientSecret: string
  restaurantGuid: string
}

interface ToastSelection {
  displayName: string | null
  price: number | null
  receiptLinePrice: number | null
  quantity: number | null
  voided: boolean
}

interface ToastCheck {
  voided: boolean
  payments?: { type: string | null }[]
  totalAmount: number | null
  amount: number | null
  selections: ToastSelection[]
}

interface ToastOrder {
  guid: string
  deleted: boolean
  numberOfGuests: number | null
  openedDate: string
  table: { guid: string } | null
  checks: ToastCheck[]
}

// Chef's Counter's real food revenue can't be trusted from Toast's own
// check totals — confirmed against a real Toast Product Mix export the
// user shared (2026-08-12): the prix-fixe experience is sold two ways,
// "Day Of Chef's Counter" ($190, rung in Toast for walk-up/day-of guests)
// and "Pre-Paid Chef's Counter" ($0.00 in Toast — the real $190/guest was
// already collected through Stripe when the ticket was purchased, so
// Toast has no record of that money at all). Summing check.totalAmount
// therefore undercounts real food revenue on any day with prepaid
// tickets. Per the user's own explicit instruction: assume every Chef's
// Counter cover is worth a flat $190 of food regardless of which path it
// came through, and only trust Toast for the beverage side (drinks are
// always ordered/paid through Toast directly, never prepaid). Beverage is
// "every non-prix-fixe selection on the check" — confirmed against the
// same export: everything else on a Chef's Counter check is a real drink
// (cocktail/wine/beer/zero-proof), so there's no separate allowlist
// needed, just excluding the two known food item names.
//
// Revised 2026-10-30 (twice). Chef's Counter is a $190 prix fixe, Tue-Sat only.
// Verified against Toast's own Sales Summary for 2026-10-29 (Chef's Counter
// revenue center = $3,337 net): prepaid tickets (OpenTable/Stripe) are rung
// on each seat's check as "Pre-Paid Chef's Counter" at $0 just to open the
// order, and the real money is rung separately, in bulk, as one "Day Of
// Chef's Counter xN" check at $190 each paid with the "Stripe" alternate
// payment type (2026-10-29: x12, $2,280). Counting every prix fixe
// selection (the old $190 x guests, then $190 x selections) therefore
// charged the same guests twice. So, for Chef's Counter checks:
//   revenue = the checks' real subtotals (check.amount) — equals Toast's own
//             revenue-center figure, and includes pairings/modifiers;
//   food    = amount rung on "Day Of" selections (the Stripe bulk check plus
//             genuine walk-up tickets); beverage = the rest of revenue
//             (drinks, pairings and, on a la carte nights, a la carte food);
//   covers  = Pre-Paid selections + Day Of selections NOT on a bulk
//             Stripe/"OTHER"-paid check. On a night with neither (Sundays,
//             a la carte nights) covers fall back to seated guests.
// Tickets rung in a bulk check beyond the prepaid count (no-shows who paid,
// or a buyout) still count in revenue but not covers.
function chefsCounterCheckSplit(checks: ToastCheck[]): { tickets: number; dayOfAmount: number; totalAmount: number } {
  let tickets = 0
  let dayOfAmount = 0
  let totalAmount = 0
  for (const c of checks) {
    if (c.voided) continue
    totalAmount += c.amount ?? 0
    const isBulkPayment = (c.payments ?? []).some(p => p.type === 'OTHER')
    for (const s of c.selections ?? []) {
      if (s.voided) continue
      const q = s.quantity ?? 1
      if (s.displayName === "Pre-Paid Chef's Counter") tickets += q
      else if (s.displayName === "Day Of Chef's Counter") {
        dayOfAmount += q * (s.receiptLinePrice ?? s.price ?? 0)
        if (!isBulkPayment) tickets += q
      }
    }
  }
  return { tickets, dayOfAmount, totalAmount }
}

// A bulk Stripe settlement check: "Day Of Chef's Counter xN" paid with an
// alternate ("OTHER") payment type. It's rung at odd times on whatever table
// is handy (seen on table 51, and with no table at all), so it's routed to
// Chef's Counter by what it contains, not by its table.
function isBulkPrixFixeCheck(c: ToastCheck): boolean {
  return !c.voided
    && (c.payments ?? []).some(p => p.type === 'OTHER')
    && (c.selections ?? []).some(s => !s.voided && s.displayName === "Day Of Chef's Counter")
}

// Urban Hearth is dinner-only; a daytime pop-up/market event (confirmed by
// the user, e.g. 2025-01-19: 39 separate orders between 11:59am-3:48pm,
// every one a guests=1 stub from a single server, no evening orders at all)
// still creates real Toast orders and shouldn't count as dinner covers.
// Orders opened before 5pm local are excluded entirely — verified against
// a real sample of normal dinner nights first: pre-5pm activity on those
// days is 0-3 stray guests=1 orders (gift cards, not seated guests), so the
// cutoff costs a real dinner night essentially nothing while correctly
// zeroing out an all-daytime day like 2025-01-19 (which previously
// inflated that day's covers to 39, on par with a real dinner night).
// 5pm, not midnight — matches the user's own stated rule ("ignore anything
// that happened before 5pm... unlikely they could have been seated early
// enough to order anything by then").
const MIN_DINNER_HOUR_LOCAL = 17
const RESTAURANT_TIME_ZONE = 'America/New_York' // see nuxt.config.ts's own confirmation of this
function isDinnerHour(openedDateIso: string): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: RESTAURANT_TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date(openedDateIso)))
  return hour >= MIN_DINNER_HOUR_LOCAL
}

// A single order's numberOfGuests above this is treated as a data-entry
// error, not a real party size — verified against real order history
// (both the live API and a manually exported CSV covering 2025-2026): real
// guest counts top out at 28 (a large private party), then jump straight
// to 133/788 on a handful of otherwise-normal seated orders (same table,
// same real check total) with no service in between — a staff fat-finger,
// not a genuinely large party. Excluded from the covers sum entirely
// (there's no way to recover the intended value), not clamped to some
// guess, and logged so a real large future party isn't silently dropped
// without a trace.
const MAX_PLAUSIBLE_GUESTS_PER_ORDER = 50

interface ToastTimeEntry {
  regularHours: number | null
  overtimeHours: number | null
  jobReference: { guid: string } | null
  employeeReference: { guid: string } | null
  deleted: boolean
}

interface ToastJob {
  guid: string
  wageFrequency: 'HOURLY' | 'SALARY'
}

// Salaried staff (confirmed live: General Manager, Executive Chef, Events
// and Retail Manager, all wageFrequency='SALARY' in Toast's own Labor
// config) clock in/out in Toast like everyone else — the GM alone did so
// on 32 of 45 real nights checked, 11-16h each — but their cost is a fixed
// monthly salary already counted in Labor budget, not an hourly wage that
// scales with the night, so their hours don't belong in a $/labor-hour
// productivity metric. Toast's own Employees API is off-limits for this
// integration (see the Toast POS integration section in CLAUDE.md), but
// wageFrequency lives on the Labor API's own /labor/v1/jobs, so no
// employee-level lookup is needed to exclude them.
async function fetchSalariedJobGuids(creds: ToastCredentials): Promise<Set<string>> {
  const res = await toastFetch(creds, '/labor/v1/jobs')
  if (!res.ok) {
    throw new Error(`Toast API request failed [/labor/v1/jobs]: ${res.status} ${await res.text()}`)
  }
  const jobs = await res.json() as ToastJob[]
  return new Set(jobs.filter(j => j.wageFrequency === 'SALARY').map(j => j.guid))
}

// Both ordersBulk and timeEntries are paginated (max pageSize 100); this
// restaurant sees well under 100 orders/entries a day today, but paginate
// generically rather than assume that stays true.
async function fetchAllPages<T>(creds: ToastCredentials, path: string, businessDate: string): Promise<T[]> {
  const results: T[] = []
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const res = await toastFetch(creds, `${path}${sep}businessDate=${businessDate}&page=${page}&pageSize=100`)
    if (!res.ok) {
      throw new Error(`Toast API request failed [${path}]: ${res.status} ${await res.text()}`)
    }
    const body = await res.json() as T[]
    if (!Array.isArray(body) || body.length === 0) break
    results.push(...body)
    if (body.length < 100) break
  }
  return results
}

function writeServerSalesForDate(isoDate: string, orders: ToastOrder[], areaMap: Map<string, string | null>) {
  try {
    const rows = aggregateServerSales(orders, (o: ToastOrder) => isChefsCounterOrder(o, areaMap))
    const db = useDb()
    const syncedAt = new Date().toISOString()
    const insert = db.prepare(`
      INSERT INTO daily_toast_server_sales (date, employee_guid, is_counter, orders, guests, net_sales, tax, non_cash_tips, void_count, turn_seconds, turn_orders, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    db.transaction(() => {
      db.prepare('DELETE FROM daily_toast_server_sales WHERE date = ?').run(isoDate)
      for (const r of rows) insert.run(isoDate, r.employeeGuid, r.isCounter, r.orders, r.guests, r.netSales, r.tax, r.nonCashTips, r.voidCount, r.turnSeconds, r.turnOrders, syncedAt)
    })()
  } catch (err) {
    console.warn(`writeServerSalesForDate(${isoDate}) failed — FOH productivity will be stale (database migration 0025 not applied? see Settings): ${err instanceof Error ? err.message : err}`)
  }
}

// Toast's sales category and menu group names (config scope; /menus is not granted), for the item rows.
async function fetchItemNames(creds: ToastCredentials): Promise<{ categories: Map<string, string>, groups: Map<string, string> }> {
  const load = async (path: string) => {
    const res = await toastFetch(creds, path)
    if (!res.ok) throw new Error(`Toast API request failed [${path}]: ${res.status} ${await res.text()}`)
    return new Map((await res.json() as { guid: string, name: string }[]).map(r => [r.guid, r.name]))
  }
  const [categories, groups] = await Promise.all([load('/config/v2/salesCategories'), load('/config/v2/menuGroups')])
  return { categories, groups }
}

// Per-item sales for Sales › Top Sellers, from the same orders (two small config calls for names).
// Non-fatal: a missing table (migration 0032 not applied) or a config error must not break covers and labor.
async function writeItemSalesForDate(creds: ToastCredentials, isoDate: string, orders: ToastOrder[]) {
  try {
    const rows = aggregateItemSales(orders, await fetchItemNames(creds))
    const db = useDb()
    const syncedAt = new Date().toISOString()
    const insert = db.prepare(`
      INSERT INTO daily_toast_item_sales (date, item_key, name, menu_group, sales_category, quantity, net_sales, gross_sales, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    db.transaction(() => {
      db.prepare('DELETE FROM daily_toast_item_sales WHERE date = ?').run(isoDate)
      for (const r of rows) insert.run(isoDate, r.itemKey, r.name, r.menuGroup, r.salesCategory, r.quantity, r.netSales, r.grossSales, syncedAt)
    })()
  } catch (err) {
    console.warn(`writeItemSalesForDate(${isoDate}) failed — Top Sellers will be stale (database migration 0032 not applied? see Settings): ${err instanceof Error ? err.message : err}`)
  }
}

function toBusinessDateParam(isoDate: string): string {
  return isoDate.replace(/-/g, '')
}

export async function syncToastMetricsForDate(creds: ToastCredentials, isoDate: string) {
  const businessDate = toBusinessDateParam(isoDate)

  const orders = await fetchAllPages<ToastOrder>(creds, '/orders/v2/ordersBulk', businessDate)
  const dinnerOrders = orders.filter(o => !o.deleted && isDinnerHour(o.openedDate))
  const covers = dinnerOrders
    .reduce((sum, o) => {
      const guests = o.numberOfGuests ?? 0
      if (guests > MAX_PLAUSIBLE_GUESTS_PER_ORDER) {
        console.warn(`syncToastMetricsForDate: dropping implausible numberOfGuests=${guests} on order ${o.guid} (${businessDate}) — treating as a data-entry error, not counted toward covers.`)
        return sum
      }
      return sum + guests
    }, 0)

  const [timeEntries, salariedJobGuids] = await Promise.all([
    fetchAllPages<ToastTimeEntry>(creds, '/labor/v1/timeEntries', businessDate),
    fetchSalariedJobGuids(creds)
  ])
  const laborHours = timeEntries
    .filter(te => !salariedJobGuids.has(te.jobReference?.guid ?? ''))
    .reduce((sum, te) => sum + (te.regularHours ?? 0) + (te.overtimeHours ?? 0), 0)

  // Per-employee hours for the Staff Hours report — from the same time
  // entries, but unlike laborHours above, salaried jobs are included.
  writeEmployeeHoursForDate(isoDate, timeEntries)

  const db = useDb()
  db.prepare(`
    INSERT INTO daily_toast_metrics (date, covers, labor_hours, synced_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (date) DO UPDATE SET
      covers = excluded.covers,
      labor_hours = excluded.labor_hours,
      synced_at = excluded.synced_at
  `).run(isoDate, covers, laborHours, new Date().toISOString())

  // Per-area breakdown — see toast-table-map.ts. Reuses the same
  // dinnerOrders (already deleted/dinner-hour filtered) rather than a
  // second Toast API call. Orders with no table (deleted/gift-card/API
  // orders, per the live spot-check in toast-table-map.ts) or a table
  // whose name didn't match a known area pattern are excluded from the
  // per-area sums but still counted in the whole-restaurant covers above.
  const areaMap = await getTableAreaMap(creds)
  // Per-server sales for the FOH Hours productivity table, from the same orders (no extra call).
  // Non-fatal: a missing table (migration not applied) must not break covers and labor hours.
  writeServerSalesForDate(isoDate, orders, areaMap)
  await writeItemSalesForDate(creds, isoDate, orders)
  const areaIds = new Map(db.prepare('SELECT id, name FROM capacity_areas').all().map((r: any) => [r.name, r.id]))
  const perArea = new Map<string, { covers: number; revenue: number; foodRevenue: number | null; beverageRevenue: number | null }>()
  // Chef's Counter covers can't be summed per order: a party's prix fixes
  // are often rung on one order (sometimes with guests=0) and its drinks on
  // another with guests=N (2026-09-29: "Day Of Chef's Counter x8" at
  // guests=0 plus a drinks-only order at guests=8 for the same 8 people),
  // so summing guests, or max(guests, prix fixes) per order, double counts.
  // On a night with any prix fixes sold, every counter guest pays one, so
  // covers = prix fixes sold; on a night with none (a la carte, e.g.
  // Sundays), covers = seated guests.
  let counterGuests = 0
  let counterPrixFixe = 0
  for (const o of dinnerOrders) {
    const bulkChecks = (o.checks ?? []).filter(isBulkPrixFixeCheck)
    const rest = (o.checks ?? []).filter(c => !isBulkPrixFixeCheck(c))
    if (bulkChecks.length) {
      const { dayOfAmount, totalAmount } = chefsCounterCheckSplit(bulkChecks)
      const counter = perArea.get('chefs counter') ?? { covers: 0, revenue: 0, foodRevenue: 0, beverageRevenue: 0 }
      counter.foodRevenue = (counter.foodRevenue ?? 0) + dayOfAmount
      counter.beverageRevenue = (counter.beverageRevenue ?? 0) + (totalAmount - dayOfAmount)
      counter.revenue += totalAmount
      perArea.set('chefs counter', counter)
    }
    const areaName = o.table ? areaMap.get(o.table.guid) : null
    if (!areaName) continue
    const guests = o.numberOfGuests ?? 0
    if (guests > MAX_PLAUSIBLE_GUESTS_PER_ORDER) continue
    const entry = perArea.get(areaName) ?? { covers: 0, revenue: 0, foodRevenue: areaName === 'chefs counter' ? 0 : null, beverageRevenue: areaName === 'chefs counter' ? 0 : null }
    if (areaName !== 'chefs counter') entry.covers += guests
    if (areaName === 'chefs counter') {
      const { tickets, dayOfAmount, totalAmount } = chefsCounterCheckSplit(rest)
      counterGuests += guests
      counterPrixFixe += tickets
      const foodRevenue = dayOfAmount
      const beverageRevenue = totalAmount - dayOfAmount
      entry.foodRevenue = (entry.foodRevenue ?? 0) + foodRevenue
      entry.beverageRevenue = (entry.beverageRevenue ?? 0) + beverageRevenue
      entry.revenue += foodRevenue + beverageRevenue
    } else {
      // check.amount is the pre-tax, pre-tip subtotal; check.totalAmount is
      // amount + taxAmount + tip (confirmed live: e.g. amount=244,
      // taxAmount=17.08, tip=52.22, totalAmount=313.30 — the three sum
      // exactly). Sales tax isn't restaurant revenue and a tip is a
      // pass-through to staff, not revenue either, so totalAmount
      // overstates real per-area revenue by a meaningful margin (tax +
      // tip commonly ~20%+ of a check) — caught 2026-08-13 when the
      // user's own Dining Room actuals looked implausibly high compared
      // to the whole-restaurant blended average check.
      const checkAmount = rest.filter(c => !c.voided).reduce((sum, c) => sum + (c.amount ?? 0), 0)
      entry.revenue += checkAmount
    }
    perArea.set(areaName, entry)
  }
  const counterEntry = perArea.get('chefs counter')
  if (counterEntry) counterEntry.covers = counterPrixFixe > 0 ? counterPrixFixe : counterGuests
  const upsertArea = db.prepare(`
    INSERT INTO daily_toast_area_metrics (date, area_id, covers, revenue, food_revenue, beverage_revenue, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (date, area_id) DO UPDATE SET
      covers = excluded.covers,
      revenue = excluded.revenue,
      food_revenue = excluded.food_revenue,
      beverage_revenue = excluded.beverage_revenue,
      synced_at = excluded.synced_at
  `)
  const syncedAt = new Date().toISOString()
  for (const [areaName, { covers: areaCovers, revenue, foodRevenue, beverageRevenue }] of perArea) {
    const areaId = areaIds.get(areaName)
    if (areaId == null) continue
    upsertArea.run(isoDate, areaId, areaCovers, revenue, foodRevenue, beverageRevenue, syncedAt)
  }

  return { covers, laborHours }
}
