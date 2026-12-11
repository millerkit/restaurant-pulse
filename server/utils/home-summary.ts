// Home › Summary (2026-11-17): a short, plain-language read of how the restaurant has been doing,
// shown first to every role. Built by fixed rules, not an AI writer, so the same data always gives
// the same words and every number matches the page it came from.
//
// How it works: each rule below looks for one finding ("guest counts up 7% on the past four
// weeks") and returns a Fact with a tone (good / neutral / concern), a size (weight, used for
// ranking and the headline) and the roles allowed to see it. buildHomeSummary() keeps only the
// facts the reader's role may see BEFORE any sentence or headline is assembled, so a GM's or Sous
// Chef's text can never be built from owner-only data. Within a section, good news comes first
// (Kit's call: the softer tone for everyone, good news first), then neutral, then concerns.
// Since 2026-12-04 a section's key numbers are tiles (a Fact's `stat`, fixed order) and only what
// the tiles and night strip don't already say is left as a sentence.
//
// Visibility (Kit, 2026-11-17):
//   owner   - everything, including Cash and loans (reserve, loan payments, gift cards).
//   gm      - covers, sales vs. goal, spend per guest, month pace, last closed month's profit,
//             food & drink cost and labor %, plus food and beverage cost each vs. plan. Profit matches the owner's figure: non-owners see
//             owner pay folded into labor, never broken out or removed.
//   kitchen, floor, beverage - since 2026-12-07 (Kit) the same sales facts as the GM: covers, sales
//             vs. goal, spend per guest, month pace, special nights' dollars. No profit or cost %
//             against targets; instead last closed month's food and beverage cost % vs. plan (beverage 2026-12-08).
//
// Profit and cost percentages are only ever stated for closed, fully synced months: month-to-date
// P&L is cash basis and understates expenses until the month's bills land.
import type Database from 'better-sqlite3'
import { roleCanViewPage, type Role } from '#shared/utils/access'
import { CORE_REVENUE_ACCOUNT_NUMBERS, EVENT_REVENUE_RANGE, MIN_COVERS_FOR_OPEN_DAY, isEventNight } from './core-revenue'
import { computeWeeklyRevenueTargets, WEEKDAYS } from './weekly-targets'
import { loadPlannedNights, type SpecialNight } from './special-nights'
import { computeBookingPace } from './booking-pace'
import { computeRevenueProjection } from './revenue-projection'
import { areaOpenChecker, loadAreaNights, type RegularNightArea } from './regular-nights'

type Db = Database.Database
export type Tone = 'good' | 'neutral' | 'concern'
type SectionKey = 'thisweek' | 'nextweek' | 'week' | 'month' | 'lastmonth' | 'cash' | 'ahead'

// A key number shown as a tile (2026-12-04, Kit: "more attractive, concise, readable"). A fact
// with a stat is shown as the tile instead of a sentence; tiles keep a fixed order (`order`).
// `areas` is an optional small by-area breakdown under the note (spend per guest, 2026-12-11; raw capacity_areas names).
export type Stat = { label: string, value: string, note?: string, dir?: 'up' | 'down', order: number, areas?: { label: string, value: string }[] }
export type StatOut = Omit<Stat, 'order'> & { tone: Tone }

type Fact = {
  id: string
  section: SectionKey
  tone: Tone
  weight: number // size of the finding (e.g. % off); ranks facts and picks the headline
  text: string
  roles: Role[]
  headline?: string // short clause for the headline, lower case ("guest counts were up 7%")
  // Week concerns about guests or spend (2026-11-19, Kit): they only matter when dine-in sales miss
  // the goal. Sales on or above goal → `calm` replaces the sentence (neutral), or it is dropped when
  // there's no calm version (a tile is kept, neutral, with `calmStat` applied). Sales short → `reason`
  // explains the shortfall in the headline.
  salesSide?: boolean // a guest/spend concern that only matters when sales miss the goal
  reason?: string
  calm?: string
  primary?: boolean // a section's main fact (sales vs. goal, guest counts, profit); listed before details of the same tone
  order?: number // Looking ahead keeps its own order (soonest first)
  stat?: Stat // shown as a tile instead of the sentence
  calmStat?: Partial<Stat> // replaces stat fields when a salesSide concern is calmed
}

// One night's card (2026-12-08, Nights merged into Summary). A night already played shows its sales
// against the night's goal; a night to come shows the guests and dine-in sales we expect (the same
// night-by-night projection Budget Check uses: the weekday's recent normal night, nudged by OpenTable
// bookings within ~3 days), its goal, and the book against what's usually booked by now.
export type NightCard = {
  date: string
  day: string // "Tue"
  dateLabel: string // "Dec 8"
  tag: 'Tonight' | 'Tomorrow' | null
  state: 'played' | 'upcoming' | 'closed' | 'missing'
  // Played: vs. its goal. To come (2026-12-08, Kit): the book vs. what's usually booked by now:
  // good = ahead (≥ 110%), neutral = on pace or too early to tell, concern = behind (75–90%) or none booked,
  // serious = well behind (< 75%). The card's chip always carries the matching ▲ ✓ ▼ ⚠ label.
  tone: 'good' | 'concern' | 'serious' | 'neutral' | 'event'
  value: string // the big number: sales for a played night, expected guests for one to come
  unit?: string // small word after the value ("guests")
  mark?: string // ✓ ▲ ▼ beside `line`, never color alone
  line?: string // "6% over goal", "~$9.1K expected · goal $8.2K"
  chip?: { cls: 'event' | 'neutral' | 'good' | 'warning' | 'serious', label: string }
  subs: string[]
  detail: string // accessible description
}

// A week panel: this week (the week of the next night to come), next week, and last week (folded to
// its headline and tiles; Daily Results has every night). Each has its own headline so it's always
// clear which week a sentence describes.
export type WeekBlock = {
  key: 'thisweek' | 'nextweek' | 'week'
  kind: 'current' | 'future' | 'past'
  pill: string
  title: string
  start: string
  end: string
  headline: string | null
  link: { to: string, label: string } | null
  nights: NightCard[] | null
  stats: StatOut[]
  items: { tone: Tone, text: string }[]
}

export type HomeSummary = {
  today: string
  toastThrough: string | null
  salesThrough: string | null
  weeks: WeekBlock[]
  notices: string[]
  sections: { key: SectionKey, title: string, link: { to: string, label: string } | null, stats: StatOut[], items: { tone: Tone, text: string }[] }[]
}

// Owner-only Cash and loans inputs, taken from the Cash & Loans route's own payload (see
// server/api/home-summary.get.ts) so the reserve figures are never re-derived here.
export type CashInputs = {
  reserve: { target: number, catchUpDate: string | null, onPaceForCatchUp: boolean | null, catchUpShortfall: number | null } | null
  upcomingPayments: { date: string, total: number }[]
  giftCards: { startDate: string, sold: number, net: number } | null
}

const ALL: Role[] = ['owner', 'gm', 'kitchen', 'floor', 'beverage']
// Sales, spend per guest and goals: everyone (Kit, 2026-12-07; they see the Sales pages too).
const SALES: Role[] = ALL
// Roles without profit or cost-% access: they get last month's food and beverage cost % on their own instead.
const STAFF: Role[] = ['kitchen', 'floor', 'beverage']
// Profit and cost % vs. targets.
const MONEY: Role[] = ['owner', 'gm']
const OWNER: Role[] = ['owner']

const STEADY_PCT = 0.05 // within ±5% reads as "in line"
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const FOOD_COST_ACCOUNTS = ['5010', '5220'] // same definition as budget-forecast.ts COST_PAIRS
const FOOD_SALES_ACCOUNTS = ['4010', '4150', '4180', '4230']
// Beverage: all 51xx costs (5115 draft supplies included) over dine-in, event and catering beverage sales.
const BEVERAGE_COST_ACCOUNTS = ['5110', '5115', '5120', '5125', '5130']
const BEVERAGE_SALES_ACCOUNTS = ['4022', '4024', '4026', '4028', '4145', '4175', '4210']

// ---- small helpers --------------------------------------------------------
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()
const pad = (n: number) => String(n).padStart(2, '0')
function monthEndIso(year: number, month: number) {
  return `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`
}
function weekdayName(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
}
function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
function money(n: number) {
  const a = Math.abs(n)
  if (a >= 1000) {
    const k = a / 1000
    return `$${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}K`
  }
  return `$${Math.round(a)}`
}
const pctWhole = (r: number) => `${Math.round(Math.abs(r) * 100)}%`
const pctOne = (r: number) => `${(Math.round(r * 1000) / 10).toFixed(1).replace(/\.0$/, '')}%`
function points(diff: number) {
  const p = Math.round(Math.abs(diff) * 1000) / 10
  return p === 1 ? 'one point' : p === 2 ? 'two points' : `${p} points`
}
function listJoin(items: string[]) {
  if (items.length <= 1) return items[0] ?? ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function sumByAccounts(db: Db, numbers: string[], from: string, to: string, table: 'actual' | 'budget'): number {
  const ph = numbers.map(() => '?').join(',')
  if (table === 'actual') {
    const r = db.prepare(`
      SELECT COALESCE(SUM(dli.amount), 0) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
      WHERE a.account_number IN (${ph}) AND dli.date BETWEEN ? AND ?
    `).get(...numbers, from, to) as { t: number }
    return r.t
  }
  const [y, m] = from.split('-').map(Number)
  const r = db.prepare(`
    SELECT COALESCE(SUM(bt.amount), 0) AS t FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE a.account_number IN (${ph}) AND bt.year = ? AND bt.month = ?
      AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_account_id = a.id)
  `).get(...numbers, y, m) as { t: number }
  return r.t
}

function categoryTotals(db: Db, from: string, to: string) {
  const rows = db.prepare(`
    SELECT a.category AS c, SUM(dli.amount) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE dli.date BETWEEN ? AND ? GROUP BY a.category
  `).all(from, to) as { c: string, t: number }[]
  return Object.fromEntries(rows.map(r => [r.c, r.t])) as Record<string, number>
}
function budgetCategoryTotals(db: Db, year: number, month: number) {
  const rows = db.prepare(`
    SELECT a.category AS c, SUM(bt.amount) AS t FROM budget_targets bt JOIN accounts a ON a.id = bt.account_id
    WHERE bt.year = ? AND bt.month = ? AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_account_id = a.id)
    GROUP BY a.category
  `).all(year, month) as { c: string, t: number }[]
  return rows.length ? Object.fromEntries(rows.map(r => [r.c, r.t])) as Record<string, number> : null
}
// Same formula as netIncome() in app/composables/useBudgetData.ts.
function netIncomeOf(t: Record<string, number>) {
  const g = (k: string) => t[k] ?? 0
  return g('revenue') - g('cogs') - g('labor') - g('opex') + g('other_income') - g('other_expense')
}

// ---- the summary ----------------------------------------------------------
export function buildHomeSummary(db: Db, role: Role, today: string, cash: CashInputs | null): HomeSummary {
  const facts: Fact[] = []
  const notices: string[] = []

  // Capped at today (synced data never runs past it in production; this keeps a dev "as of" day honest).
  const toastThrough = (db.prepare('SELECT MIN(MAX(date), ?) AS d FROM daily_toast_metrics').get(today) as { d: string | null }).d
  const salesThrough = (db.prepare('SELECT MIN(MAX(date), ?) AS d FROM daily_line_items').get(today) as { d: string | null }).d
  const weekly = computeWeeklyRevenueTargets()
  const targetOn = (iso: string) => weekly.forDate(iso).targetByDow.get(dow(iso)) ?? null

  const coversRows = db.prepare('SELECT date, covers FROM daily_toast_metrics WHERE date >= ?').all(addDays(today, -120)) as { date: string, covers: number }[]
  const coversOn = new Map(coversRows.map(r => [r.date, r.covers]))
  const corePh = CORE_REVENUE_ACCOUNT_NUMBERS.map(() => '?').join(',')
  const coreOn = new Map((db.prepare(`
    SELECT dli.date AS date, SUM(dli.amount) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.account_number IN (${corePh}) AND dli.date >= ? GROUP BY dli.date
  `).all(...CORE_REVENUE_ACCOUNT_NUMBERS, addDays(today, -120)) as { date: string, t: number }[]).map(r => [r.date, r.t]))
  const eventOn = new Map((db.prepare(`
    SELECT dli.date AS date, SUM(dli.amount) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.account_number >= ? AND a.account_number < ? AND dli.date >= ? GROUP BY dli.date
  `).all(EVENT_REVENUE_RANGE.from, EVENT_REVENUE_RANGE.toExclusive, addDays(today, -120)) as { date: string, t: number }[]).map(r => [r.date, r.t]))
  const planned = loadPlannedNights(db, addDays(today, -120), addDays(today, 45))

  // Freshness: say so rather than describe stale numbers as current.
  const lastSync = db.prepare('SELECT status FROM sync_runs ORDER BY id DESC LIMIT 1').get() as { status: string } | undefined
  if (lastSync && lastSync.status !== 'success' && lastSync.status !== 'running') {
    notices.push('The last nightly sync didn’t finish, so some numbers may be a day or two behind.')
  }
  if (toastThrough && toastThrough < addDays(today, -3)) {
    notices.push(`Guest counts are only synced through ${shortDate(toastThrough)}.`)
  }
  if (salesThrough && salesThrough < addDays(today, -3)) {
    notices.push(`Sales from QuickBooks are only synced through ${shortDate(salesThrough)}, so dollar figures are left out until they catch up.`)
  }

  // Spend per guest by area over the same regular nights as the week's tile (Kit, 2026-12-11: the tile is the
  // whole restaurant, which Chef's Counter's prix fixe pulls up). Toast check revenue ÷ the area's guests, on
  // nights the area was open (the Covers & Spend rule); an area with under 10 guests is left off.
  const areaRows = db.prepare(`
    SELECT id, name, capacity_nov_apr, capacity_may_oct, closed_dows, closed_from FROM capacity_areas ORDER BY id
  `).all() as RegularNightArea[]
  const spendByArea = (dates: string[]): { label: string, value: string }[] => {
    if (!dates.length) return []
    const from = dates[0]!, to = dates[dates.length - 1]!
    const areaNights = loadAreaNights(db, from, to)
    const areaOpen = areaOpenChecker(db, from, to)
    return areaRows.flatMap((a) => {
      let covers = 0, revenue = 0
      for (const d of dates) {
        if (!areaOpen(a, d)) continue
        const r = areaNights.get(`${d}|${a.id}`)
        covers += r?.covers ?? 0
        revenue += r?.revenue ?? 0
      }
      return covers >= 10 ? [{ label: a.name, value: money(revenue / covers) }] : []
    })
  }

  // ---- Shared night helpers for both week blocks ----
  type Night = {
    date: string, covers: number | null, core: number | null, event: number,
    plan: SpecialNight | null, coversTarget: number | null, dollarTarget: number | null,
    kind: 'ordinary' | 'event' | 'closed'
  }
  const nightsFor = (from: string): Night[] => Array.from({ length: 6 }, (_, i) => {
    const date = addDays(from, i)
    const plan = planned.get(date) ?? null
    const t = targetOn(date)
    const covers = coversOn.get(date) ?? null
    const core = coreOn.get(date) ?? null
    const event = eventOn.get(date) ?? 0
    let kind: Night['kind'] = 'ordinary'
    if (plan && (plan.kind === 'closed' || plan.kind === 'offsite')) kind = 'closed'
    // Too few guests reads as closed only once the night is synced; a night to come has no covers yet.
    // A dated buyout/event is never "closed", even when few guests were counted (a buyout's guests mostly aren't).
    else if (plan && (plan.kind === 'buyout' || plan.kind === 'event')) kind = 'event'
    else if (!!toastThrough && date <= toastThrough && (covers ?? 0) < MIN_COVERS_FOR_OPEN_DAY && !(event > 0)) kind = 'closed'
    else if (t?.dollarTarget != null && isEventNight(core ?? 0, event, t.dollarTarget)) kind = 'event'
    return { date, covers, core, event, plan, coversTarget: t?.coversTarget ?? null, dollarTarget: t?.dollarTarget ?? null, kind }
  })

  // Special nights that have happened (buyouts, events, closures) in a week block.
  const specialFacts = (nights: Night[], section: SectionKey, salesSynced: boolean) => {
    for (const n of nights) {
      if (!n.plan && n.kind !== 'event') continue
      const day = weekdayName(n.date)
      if (n.plan?.kind === 'closed') continue // the night strip shows it (with the holiday's name)
      const label = n.plan?.note ? n.plan.note : n.plan?.kind === 'buyout' ? 'buyout' : n.plan?.kind === 'offsite' ? 'off-site event' : n.plan?.kind === 'catering' ? 'catering' : 'event'
      const guests = n.covers && n.covers >= MIN_COVERS_FOR_OPEN_DAY ? `, with ${n.covers} guests` : ''
      // Without synced sales, the dollar-free sentence; with them, the one below.
      if (!salesSynced) facts.push({ id: `special-${n.date}`, section, tone: 'neutral', weight: 0, roles: ALL, text: `${day} was the ${label}${guests}.` })
      if (salesSynced) {
        // Event sales (41xx) only; a buyout's price rings into dine-in, so that night's dine-in counts.
        const brought = n.plan?.kind === 'buyout' ? (n.core ?? 0) : n.event
        facts.push({
          id: `special-$-${n.date}`, section, tone: brought > 0 ? 'good' : 'neutral', weight: 0, roles: SALES,
          text: brought > 0 ? `${day}’s ${label} brought in ${money(brought)}${guests}.` : `${day} was the ${label}${guests}.`
        })
      }
    }
  }

  // ---- Forecasts for nights to come ----
  // Bookings: 14 nights from the latest OpenTable upload, shown only when the upload is fresh.
  let pace: ReturnType<typeof computeBookingPace> | null = null
  try { pace = computeBookingPace(db, { nights: 14 }) } catch { /* no reservations data */ }
  const paceFresh = !!pace?.available && pace.staleDays < pace.staleAfterDays
  const paceOn = new Map(pace?.available ? pace.nights.map(n => [n.date, n]) : [])
  // Expected dine-in sales and guests per night: the same night-by-night projection as Budget Check,
  // for every month the next two weeks touch.
  const projectedOn = new Map<string, { expected: number | null, expectedCovers: number | null }>()
  const projMonths = new Set<string>()
  for (let d = today; d <= addDays(today, 14); d = addDays(d, 1)) projMonths.add(d.slice(0, 7))
  for (const ym of projMonths) {
    const [py, pm] = ym.split('-').map(Number) as [number, number]
    try {
      for (const n of computeRevenueProjection(db, py, pm).nights) projectedOn.set(n.date, { expected: n.expected, expectedCovers: n.expectedCovers })
    } catch { /* no projection: cards fall back to goals */ }
  }
  // Last night's labor (owner and GM): on the latest played night's card.
  const laborHoursOn = (iso: string) => (db.prepare('SELECT labor_hours AS hours FROM daily_toast_metrics WHERE date = ?').get(iso) as { hours: number | null } | undefined)?.hours ?? null
  const totalSalesOn = (iso: string) => (db.prepare(`
    SELECT COALESCE(SUM(dli.amount), 0) AS t FROM daily_line_items dli JOIN accounts a ON a.id = dli.account_id
    WHERE a.category = 'revenue' AND dli.date = ?
  `).get(iso) as { t: number }).t

  const MIN_TYPICAL_FOR_PACE_CHIP = 5 // 2 booked vs. "usually 1" is noise
  const moneyFull = (n: number) => `$${Math.round(n).toLocaleString()}`
  const paceChip = (ratio: number | null): NightCard['chip'] | undefined => {
    if (ratio == null) return undefined
    if (ratio >= 1.1) return { cls: 'good', label: '▲ Booking ahead' }
    if (ratio >= 0.9) return { cls: 'good', label: '✓ On pace' }
    if (ratio >= 0.75) return { cls: 'warning', label: '▼ Booking behind' }
    return { cls: 'serious', label: '▼ Well behind' }
  }
  // Expected for a night to come: dine-in (incl. a buyout's price) plus a dated event's own sales.
  const expectedSalesOn = (n: Night): number | null => {
    const p = projectedOn.get(n.date)
    if (n.plan && (n.plan.kind === 'closed' || n.plan.kind === 'offsite')) return 0 // no dinner service (the week goal leaves these nights out too)
    if (p?.expected == null) return null
    return p.expected + (n.plan?.kind === 'event' || n.plan?.kind === 'catering' ? n.plan.eventRevenue : 0)
  }

  const cardFor = (n: Night, through: string, salesSynced: boolean): NightCard => {
    const base = {
      date: n.date,
      day: WEEKDAYS.find(w => w.dow === dow(n.date))!.short,
      dateLabel: shortDate(n.date),
      tag: n.date === today ? 'Tonight' as const : n.date === addDays(today, 1) ? 'Tomorrow' as const : null,
      subs: [] as string[]
    }
    const name = weekdayName(n.date)
    const planNote = n.plan?.holiday ?? n.plan?.note ?? null
    // ---- played ----
    if (n.date <= through) {
      if (n.kind === 'closed') {
        return { ...base, state: 'closed', tone: 'neutral', value: 'Closed', subs: planNote ? [planNote] : [], detail: `${name}: closed${planNote ? ` (${planNote})` : ''}` }
      }
      const guests = n.covers != null ? `${n.covers} guests` : null
      if (n.kind === 'event') {
        const label = n.plan?.kind === 'buyout' ? '★ Buyout' : '★ Event'
        const value = salesSynced ? moneyFull((n.core ?? 0) + n.event) : guests ?? '—'
        return { ...base, state: 'played', tone: 'event', value, chip: { cls: 'event', label }, subs: [salesSynced ? guests : null, n.plan?.note ?? null].filter(Boolean) as string[], detail: `${name}: ${n.plan?.note ?? 'special night'}, ${value}` }
      }
      const actual = salesSynced ? n.core : n.covers
      const target = salesSynced ? n.dollarTarget : n.coversTarget
      const subs: string[] = []
      if (salesSynced && guests) subs.push(guests)
      if (salesSynced && n.dollarTarget != null) subs.push(`goal ${money(n.dollarTarget)}`)
      const hours = n.date === through && MONEY.includes(role) ? laborHoursOn(n.date) : null
      if (hours) subs.push(`${hours.toFixed(0)} labor hrs, $${Math.round(totalSalesOn(n.date) / hours)}/hr`)
      if (actual == null) return { ...base, state: 'missing', tone: 'neutral', value: '—', subs: ['No data synced'], detail: `${name}: no data` }
      const value = salesSynced ? moneyFull(actual) : `${actual}`
      const unit = salesSynced ? undefined : 'guests'
      if (!target) return { ...base, state: 'played', tone: 'neutral', value, unit, subs: subs.filter(Boolean), detail: `${name}: ${value}` }
      const r = actual / target - 1
      const tone = r > -STEADY_PCT ? 'good' as const : 'concern' as const
      const mark = r >= STEADY_PCT ? '▲' : r > -STEADY_PCT ? '✓' : '▼'
      const noun = salesSynced ? 'goal' : 'expected'
      const line = Math.round(r * 100) === 0 ? `on ${noun}` : `${pctWhole(r)} ${r > 0 ? 'over' : 'under'} ${noun}`
      return { ...base, state: 'played', tone, value, unit, mark, line, subs: subs.filter(Boolean), detail: `${name}: ${value}${unit ? ` ${unit}` : ''}, ${line}` }
    }
    // ---- to come ----
    if (n.date < today) return { ...base, state: 'missing', tone: 'neutral', value: '—', subs: ['Not synced yet'], detail: `${name}: not synced yet` }
    const p = n.plan
    if (p && (p.kind === 'closed' || p.kind === 'offsite')) {
      const label = p.kind === 'offsite' ? '◦ Off-site, no dinner' : '◦ Closed'
      return { ...base, state: 'closed', tone: 'neutral', value: '', chip: { cls: 'neutral', label }, subs: planNote ? [planNote] : [], detail: `${name}: ${label.slice(2)}${planNote ? ` (${planNote})` : ''}` }
    }
    const goal = n.dollarTarget
    const goalText = goal != null ? `goal ${money(goal)}` : null
    if (p && (p.kind === 'buyout' || p.kind === 'event')) {
      const dollars = p.kind === 'buyout' ? p.expectedRevenue : p.eventRevenue
      const label = `★ ${p.kind === 'buyout' ? 'Buyout' : 'Event'}${dollars > 0 ? ` · ${money(dollars)}` : ''}`
      return { ...base, state: 'upcoming', tone: 'event', value: '', chip: { cls: 'event', label }, subs: p.note ? [p.note] : [], detail: `${name}: ${label.slice(2)}${p.note ? ` (${p.note})` : ''}` }
    }
    const proj = projectedOn.get(n.date)
    const expSales = expectedSalesOn(n)
    const value = proj?.expectedCovers != null ? `~${proj.expectedCovers}` : '—'
    const unit = proj?.expectedCovers != null ? 'guests' : undefined
    const line = expSales != null ? `~${money(expSales)} expected` : undefined
    const subs: string[] = goalText ? [goalText] : []
    let chip: NightCard['chip'] | undefined = p?.kind === 'catering' ? { cls: 'event', label: '★ Catering' } : undefined
    let tone: NightCard['tone'] = 'neutral'
    const bp = paceFresh ? paceOn.get(n.date) : undefined
    if (bp && bp.booked != null) {
      if (bp.booked === 0 && (bp.typicalBooked ?? 0) >= 10) {
        chip = chip ?? { cls: 'warning', label: '⚠ None booked' }
        tone = 'concern'
      } else if ((bp.typicalBooked ?? 0) >= MIN_TYPICAL_FOR_PACE_CHIP && bp.pace != null) {
        chip = chip ?? paceChip(bp.pace)
        tone = bp.pace >= 1.1 ? 'good' : bp.pace >= 0.9 ? 'neutral' : bp.pace >= 0.75 ? 'concern' : 'serious'
      }
      subs.push(`${bp.booked} booked${bp.typicalBooked != null ? `, usually ${bp.typicalBooked}` : ''}`)
    }
    return { ...base, state: 'upcoming', tone, value, unit, line, chip, subs, detail: `${name}: expect ${value.replace('~', 'about ')} ${unit ?? ''}${line ? `, ${line}` : ''}${goalText ? `, ${goalText}` : ''}` }
  }

  // A week's expected dine-in total (played nights at actual, nights to come at the projection), as a
  // tile against the week's goal. Null when a night to come can't be projected or sales aren't synced.
  const weekOutlook = (nights: Night[], through: string, salesSynced: boolean) => {
    let total = 0, goal = 0
    for (const n of nights) {
      if (n.kind !== 'closed' && n.dollarTarget != null && !(n.plan && (n.plan.kind === 'closed' || n.plan.kind === 'offsite'))) goal += n.dollarTarget
      if (n.date <= through) {
        if (!salesSynced) return null
        if (n.kind !== 'closed') total += (n.core ?? 0) + (n.kind === 'event' ? n.event : 0)
      } else {
        if (n.date < today) return null
        const e = expectedSalesOn(n)
        if (e == null) return null
        total += e
      }
    }
    return goal > 0 ? { total, goal } : null
  }
  const outlookFact = (section: SectionKey, id: string, label: string, o: { total: number, goal: number }) => {
    const diff = o.total / o.goal - 1
    const tone: Tone = diff >= 0.02 ? 'good' : diff > -STEADY_PCT ? 'neutral' : 'concern'
    const note = diff >= 0.02 ? `${pctWhole(diff)} above ${money(o.goal)} goal` : diff > -STEADY_PCT ? `close to ${money(o.goal)} goal` : `${pctWhole(diff)} short of ${money(o.goal)} goal`
    facts.push({ id, section, tone, weight: 0, roles: SALES, text: '', stat: { label, value: `~${money(o.total)}`, note, dir: tone === 'good' ? 'up' : tone === 'concern' ? 'down' : undefined, order: 4 } })
  }
  // Booked so far for a week's regular nights to come (fresh upload only), as a tile.
  const bookedFact = (section: SectionKey, nights: Night[]) => {
    if (!paceFresh) return
    let booked = 0, typical = 0, count = 0
    for (const n of nights) {
      const bp = paceOn.get(n.date)
      if (n.date < today || n.plan || !bp || bp.booked == null || bp.typicalBooked == null) continue
      booked += bp.booked; typical += bp.typicalBooked; count++
    }
    if (!count || typical <= 0) return
    const r = booked / typical
    const tone: Tone = r >= 0.9 ? 'good' : r >= 0.75 ? 'neutral' : 'concern'
    facts.push({ id: `${section}-booked`, section, tone, weight: 0, roles: ALL, text: '', stat: { label: `Booked so far (${count} night${count === 1 ? '' : 's'})`, value: booked.toLocaleString(), note: `usually ${typical.toLocaleString()} by now`, dir: r >= 1.1 ? 'up' : r < 0.9 ? 'down' : undefined, order: 5 } })
  }

  // ---- Last week (the most recent complete Tue–Sun with covers synced) ----
  let week: { start: string, end: string } | null = null
  if (toastThrough) {
    const lastSunday = addDays(toastThrough, -dow(toastThrough)) // Sunday on/before
    const start = addDays(lastSunday, -5)
    week = { start, end: lastSunday }
    const salesSynced = !!salesThrough && salesThrough >= lastSunday

    const nights = nightsFor(start)
    const ordinary = nights.filter(n => n.kind === 'ordinary' && n.covers != null)
    const open = nights.filter(n => n.kind !== 'closed')
    const totalGuests = open.reduce((s, n) => s + (n.covers ?? 0), 0)

    // Guest counts vs. the four weeks before (per ordinary open night, so a closure doesn't skew it).
    const prior: Night[] = []
    for (let w = 1; w <= 4; w++) prior.push(...nightsFor(addDays(start, -7 * w)).filter(n => n.kind === 'ordinary' && n.covers != null))
    if (ordinary.length >= 3 && prior.length >= 8) {
      const cur = ordinary.reduce((s, n) => s + n.covers!, 0) / ordinary.length
      const base = prior.reduce((s, n) => s + n.covers!, 0) / prior.length
      const chg = cur / base - 1
      const over = `${totalGuests.toLocaleString()} guests over ${open.length} nights`
      const stat = (note?: string, dir?: 'up' | 'down'): Stat => ({ label: `Guests (${open.length} nights)`, value: totalGuests.toLocaleString(), note, dir, order: 2 })
      if (chg >= STEADY_PCT) {
        facts.push({ id: 'covers', primary: true, section: 'week', tone: 'good', weight: chg, roles: ALL, text: `Guest counts were up ${pctWhole(chg)} on the past four weeks, with ${over}.`, headline: `guest counts were up ${pctWhole(chg)}`, stat: stat(`${pctWhole(chg)} above recent weeks`, 'up') })
      } else if (chg <= -STEADY_PCT) {
        facts.push({ id: 'covers', primary: true, section: 'week', tone: 'concern', weight: -chg, roles: ALL, text: `Guest counts came in ${pctWhole(chg)} below the past four weeks, at ${over}.`, headline: `guest counts were ${pctWhole(chg)} below recent weeks`, salesSide: true, reason: `guest counts ${pctWhole(chg)} below recent weeks`, calm: `Guest counts came in at ${over}.`, stat: stat(`${pctWhole(chg)} below recent weeks`, 'down'), calmStat: { note: undefined, dir: undefined } })
      } else {
        facts.push({ id: 'covers', primary: true, section: 'week', tone: 'neutral', weight: 0, roles: ALL, text: `Guest counts held steady at ${over}, in line with the past four weeks.`, stat: stat('in line with recent weeks') })
      }
    }

    specialFacts(nights, 'week', salesSynced)

    // Sales vs. the weekly goal, and spend per guest.
    if (salesSynced) {
      const goalNights = nights.filter(n => n.kind !== 'closed' && n.dollarTarget != null)
      const goal = goalNights.reduce((s, n) => s + n.dollarTarget!, 0)
      const actual = goalNights.reduce((s, n) => s + (n.core ?? 0) + (n.kind === 'event' ? n.event : 0), 0)
      if (goal > 0) {
        const diff = actual / goal - 1
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Dine-in sales', value: money(actual), note, dir, order: 1 })
        if (diff >= 0.02) {
          facts.push({ id: 'sales', primary: true, section: 'week', tone: 'good', weight: diff, roles: SALES, text: `Dine-in sales reached ${money(actual)}, ${pctWhole(diff)} above the weekly goal of ${money(goal)}.`, headline: `dine-in sales beat the weekly goal by ${pctWhole(diff)}`, stat: stat(`${pctWhole(diff)} above ${money(goal)} goal`, 'up') })
        } else if (diff > -STEADY_PCT) {
          facts.push({ id: 'sales', primary: true, section: 'week', tone: 'neutral', weight: 0, roles: SALES, text: `Dine-in sales came in at ${money(actual)}, close to the weekly goal of ${money(goal)}.`, stat: stat(`close to ${money(goal)} goal`) })
        } else {
          facts.push({ id: 'sales', primary: true, section: 'week', tone: 'concern', weight: -diff, roles: SALES, text: `Dine-in sales reached ${money(actual)}, about ${pctWhole(diff)} short of the ${money(goal)} weekly goal.`, headline: `dine-in sales finished about ${pctWhole(diff)} short of goal`, stat: stat(`${pctWhole(diff)} short of ${money(goal)} goal`, 'down') })
        }
      }
      const spendNights = ordinary.filter(n => (n.core ?? 0) > 0)
      const typical = weekly.forDate(lastSunday).avgSpendPerCover
      if (spendNights.length >= 3 && typical) {
        const spend = spendNights.reduce((s, n) => s + n.core!, 0) / spendNights.reduce((s, n) => s + n.covers!, 0)
        const chg = spend / typical - 1
        const areas = spendByArea(spendNights.map(n => n.date))
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Spend per guest, all areas', value: money(spend), note, dir, order: 3, areas })
        if (chg >= 0.04) facts.push({ id: 'spend', section: 'week', tone: 'good', weight: chg, roles: SALES, text: `Guests spent about ${money(spend)} each, up from a typical ${money(typical)}.`, headline: 'guests spent more per visit', stat: stat(`typical ${money(typical)}`, 'up') })
        else if (chg <= -0.04) facts.push({ id: 'spend', section: 'week', tone: 'concern', weight: -chg, roles: SALES, text: `Spend per guest eased to about ${money(spend)}, from a typical ${money(typical)}.`, headline: 'spend per guest dipped', salesSide: true, reason: 'lower spend per guest', stat: stat(`typical ${money(typical)}`, 'down'), calmStat: { dir: undefined } })
        else facts.push({ id: 'spend', section: 'week', tone: 'neutral', weight: 0, roles: SALES, text: `Spend per guest held steady at about ${money(spend)}.`, stat: stat(`typical ${money(typical)}`) })
      }
    }

  }

  // ---- This week so far (the current Tue–Sun, through the last synced night before today) ----
  // Skipped only when it is the same week as "Last week" (Mondays). From Tuesday on it shows even before a
  // night of it has synced (Kit, 2026-12-07: the week changes over on Tuesday), as a strip of nights to come.
  // "This week" is the week of the next night to come (Kit, 2026-12-07): on a Monday it is the Tue–Sun
  // starting tomorrow, from Tuesday the current one.
  let thisWeek: { start: string, end: string, through: string, started: boolean, cards: NightCard[] } | null = null
  let thisWeekGoal = 0 // the week's dine-in goal, for the not-yet-started headline
  const thisStart = dow(today) === 1 ? addDays(today, 1) : addDays(today, -((dow(today) + 5) % 7)) // Tuesday
  const thisThrough = toastThrough ? (toastThrough < today ? toastThrough : addDays(today, -1)) : null
  if (!week || thisStart > week.start) {
    const started = !!thisThrough && thisThrough >= thisStart
    // Before any night of it syncs, "through" is the Monday before, so every night reads as to come.
    const through = started ? thisThrough! : addDays(thisStart, -1)
    thisWeek = { start: thisStart, end: addDays(thisStart, 5), through, started, cards: [] }
    const thisThroughDay = through
    const salesSynced = started && !!salesThrough && salesThrough >= thisThroughDay
    const nights = nightsFor(thisStart)
    const past = nights.filter(n => n.date <= thisThroughDay)

    // Guests on regular nights so far vs. what's expected for those weekdays (same targets as This Week).
    const judged = past.filter(n => n.kind === 'ordinary' && n.covers != null && n.coversTarget && n.coversTarget > 0)
    if (judged.length) {
      const guests = judged.reduce((s, n) => s + n.covers!, 0)
      const expected = judged.reduce((s, n) => s + n.coversTarget!, 0)
      const r = guests / expected - 1
      const over = `${guests.toLocaleString()} guests over ${judged.length} regular night${judged.length === 1 ? '' : 's'} so far`
      const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: `Guests (${judged.length} night${judged.length === 1 ? '' : 's'})`, value: guests.toLocaleString(), note, dir, order: 2 })
      if (r >= STEADY_PCT) facts.push({ id: 'tw-covers', primary: true, section: 'thisweek', tone: 'good', weight: r, roles: ALL, text: `${cap(over)}, ${pctWhole(r)} more than expected for those nights.`, headline: `guest counts are ${pctWhole(r)} ahead of expected`, stat: stat(`${pctWhole(r)} above expected`, 'up') })
      else if (r <= -STEADY_PCT) facts.push({ id: 'tw-covers', primary: true, section: 'thisweek', tone: 'concern', weight: -r, roles: ALL, text: `${cap(over)}, ${pctWhole(r)} fewer than expected for those nights.`, headline: `guest counts are ${pctWhole(r)} behind expected`, salesSide: true, reason: `guest counts ${pctWhole(r)} behind expected`, calm: `${cap(over)}.`, stat: stat(`${pctWhole(r)} below expected`, 'down'), calmStat: { note: `about ${Math.round(expected)} expected`, dir: undefined } })
      else facts.push({ id: 'tw-covers', primary: true, section: 'thisweek', tone: 'neutral', weight: 0, roles: ALL, text: `${cap(over)}, about what’s expected for those nights.`, stat: stat('about as expected') })
    }

    // Special nights this week are on their cards (★ Buyout / Event with the dollars), so no sentence repeats them.

    // Dine-in sales so far vs. the goal for the same nights.
    if (salesSynced) {
      const goalNights = past.filter(n => n.kind !== 'closed' && n.dollarTarget != null)
      const goal = goalNights.reduce((s, n) => s + n.dollarTarget!, 0)
      const actual = goalNights.reduce((s, n) => s + (n.core ?? 0) + (n.kind === 'event' ? n.event : 0), 0)
      if (goal > 0) {
        const diff = actual / goal - 1
        const after = `after ${goalNights.length} night${goalNights.length === 1 ? '' : 's'}`
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Dine-in sales', value: money(actual), note, dir, order: 1 })
        if (diff >= 0.02) facts.push({ id: 'tw-sales', primary: true, section: 'thisweek', tone: 'good', weight: diff, roles: SALES, text: `Dine-in sales are at ${money(actual)} ${after}, ${pctWhole(diff)} above the ${money(goal)} goal for those nights.`, headline: `dine-in sales are ${pctWhole(diff)} ahead of goal`, stat: stat(`${pctWhole(diff)} above ${money(goal)} goal`, 'up') })
        else if (diff > -STEADY_PCT) facts.push({ id: 'tw-sales', primary: true, section: 'thisweek', tone: 'neutral', weight: 0, roles: SALES, text: `Dine-in sales are at ${money(actual)} ${after}, close to the ${money(goal)} goal for those nights.`, stat: stat(`close to ${money(goal)} goal`) })
        else facts.push({ id: 'tw-sales', primary: true, section: 'thisweek', tone: 'concern', weight: -diff, roles: SALES, text: `Dine-in sales are at ${money(actual)} ${after}, about ${pctWhole(diff)} short of the ${money(goal)} goal for those nights.`, headline: `dine-in sales are about ${pctWhole(diff)} behind goal`, stat: stat(`${pctWhole(diff)} short of ${money(goal)} goal`, 'down') })
      }
      // Spend per guest on regular nights so far (two or more), mainly to explain a sales shortfall.
      const spendNights = past.filter(n => n.kind === 'ordinary' && (n.core ?? 0) > 0 && (n.covers ?? 0) > 0)
      const typical = weekly.forDate(thisStart).avgSpendPerCover
      if (spendNights.length >= 2 && typical) {
        const spend = spendNights.reduce((s, n) => s + n.core!, 0) / spendNights.reduce((s, n) => s + n.covers!, 0)
        const chg = spend / typical - 1
        const areas = spendByArea(spendNights.map(n => n.date))
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Spend per guest, all areas', value: money(spend), note, dir, order: 3, areas })
        if (chg >= 0.04) facts.push({ id: 'tw-spend', section: 'thisweek', tone: 'good', weight: chg, roles: SALES, text: `Guests are spending about ${money(spend)} each, up from a typical ${money(typical)}.`, headline: 'guests are spending more per visit', stat: stat(`typical ${money(typical)}`, 'up') })
        else if (chg <= -0.04) facts.push({ id: 'tw-spend', section: 'thisweek', tone: 'concern', weight: -chg, roles: SALES, text: `Spend per guest is about ${money(spend)}, below a typical ${money(typical)}.`, headline: 'spend per guest is down', salesSide: true, reason: 'lower spend per guest', stat: stat(`typical ${money(typical)}`, 'down'), calmStat: { dir: undefined } })
        else facts.push({ id: 'tw-spend', section: 'thisweek', tone: 'neutral', weight: 0, roles: SALES, text: `Spend per guest is about ${money(spend)}, near a typical ${money(typical)}.`, stat: stat(`typical ${money(typical)}`) })
      }
    }

    thisWeek.cards = nights.map(n => cardFor(n, thisThroughDay, salesSynced))
    const outlook = weekOutlook(nights, thisThroughDay, salesSynced || !started)
    if (outlook) outlookFact('thisweek', 'tw-outlook', started ? 'Week heading for' : 'Week expected', outlook)
    if (!started) bookedFact('thisweek', nights)
    if (!started) {
      thisWeekGoal = nights.filter(n => n.kind !== 'closed' && !(n.plan && (n.plan.kind === 'closed' || n.plan.kind === 'offsite')) && n.dollarTarget != null)
        .reduce((sum, n) => sum + n.dollarTarget!, 0)
    }
  }

  // ---- Next week: what we expect and how the book looks ----
  const nextStart = addDays(thisStart, 7)
  const nextNights = nightsFor(nextStart)
  const nextCards = nextNights.map(n => cardFor(n, addDays(nextStart, -1), false))
  const nextOutlook = weekOutlook(nextNights, addDays(nextStart, -1), true)
  if (nextOutlook) outlookFact('nextweek', 'nw-outlook', 'Week expected', nextOutlook)
  bookedFact('nextweek', nextNights)

  // ---- This month so far ----
  const [ty, tm] = today.split('-').map(Number) as [number, number]
  const monthName = MONTH_NAMES[tm - 1]!
  const monthStart = `${ty}-${pad(tm)}-01`
  if (toastThrough && toastThrough >= monthStart) {
    let guests = 0, expected = 0, n = 0
    for (let d = monthStart; d <= toastThrough; d = addDays(d, 1)) {
      if (dow(d) === 1 || planned.has(d)) continue
      const c = coversOn.get(d)
      const t = targetOn(d)?.coversTarget
      if (c == null || c < MIN_COVERS_FOR_OPEN_DAY || !t) continue
      guests += c; expected += t; n++
    }
    if (n >= 3 && expected > 0) {
      const r = guests / expected - 1
      const over = `${guests.toLocaleString()} guests over ${n} regular nights`
      const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Guests so far', value: guests.toLocaleString(), note, dir, order: 2 })
      if (r >= STEADY_PCT) facts.push({ id: 'month-guests', primary: true, section: 'month', tone: 'good', weight: r, roles: ALL, text: `${monthName} is running ${pctWhole(r)} ahead of expected guests so far, with ${over}.`, stat: stat(`${pctWhole(r)} above expected`, 'up') })
      else if (r <= -STEADY_PCT) facts.push({ id: 'month-guests', primary: true, section: 'month', tone: 'concern', weight: -r, roles: ALL, text: `${monthName} is running ${pctWhole(r)} below expected guests so far, with ${over}.`, stat: stat(`${pctWhole(r)} below expected`, 'down') })
      else facts.push({ id: 'month-guests', primary: true, section: 'month', tone: 'neutral', weight: 0, roles: ALL, text: `${monthName} is on pace for expected guests so far, with ${over}.`, stat: stat('about as expected') })
    }
  }

  // Dine-in sales projection for the month vs. its frozen plan.
  if (salesThrough && salesThrough >= addDays(today, -3)) {
    try {
      const proj = computeRevenueProjection(db, ty, tm)
      const plan = sumByAccounts(db, CORE_REVENUE_ACCOUNT_NUMBERS, monthStart, monthEndIso(ty, tm), 'budget')
      if (proj.knownThrough && proj.missingHistory === 0 && plan > 0) {
        const r = proj.projectedCoreTotal / plan - 1
        const left = proj.nights.filter(x => !(x.special && (x.special.kind === 'closed' || x.special.kind === 'offsite'))).length
        const leftText = left > 0 ? `, with ${left} service night${left === 1 ? '' : 's'} still to go` : ''
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label: 'Projected dine-in', value: money(proj.projectedCoreTotal), note, dir, order: 1 })
        if (r >= 0.03) facts.push({ id: 'month-sales', primary: true, section: 'month', tone: 'good', weight: r, roles: SALES, text: `${monthName} is on track for about ${money(proj.projectedCoreTotal)} in dine-in sales, ${pctWhole(r)} above plan${leftText}.`, stat: stat(`${pctWhole(r)} above ${money(plan)} plan`, 'up') })
        else if (r > -0.03) facts.push({ id: 'month-sales', primary: true, section: 'month', tone: 'neutral', weight: 0, roles: SALES, text: `${monthName} is on track for about ${money(proj.projectedCoreTotal)} in dine-in sales, close to the plan of ${money(plan)}${leftText}.`, stat: stat(`close to ${money(plan)} plan`) })
        else facts.push({ id: 'month-sales', primary: true, section: 'month', tone: 'concern', weight: -r, roles: SALES, text: `${monthName} is heading for about ${money(proj.projectedCoreTotal)} in dine-in sales, ${pctWhole(r)} below the plan of ${money(plan)}${leftText}.`, stat: stat(`${pctWhole(r)} below ${money(plan)} plan`, 'down') })
      }
    } catch { /* projection unavailable: the sentence is simply left out */ }
  }

  // Last closed, fully synced month: profit, cost percentages, food cost.
  const prev = tm === 1 ? { y: ty - 1, m: 12 } : { y: ty, m: tm - 1 }
  const prevEnd = monthEndIso(prev.y, prev.m)
  const prevStart = `${prev.y}-${pad(prev.m)}-01`
  const prevName = MONTH_NAMES[prev.m - 1]!
  if (salesThrough && salesThrough >= prevEnd) {
    const actual = categoryTotals(db, prevStart, prevEnd)
    const revenue = actual.revenue ?? 0
    if (revenue > 0) {
      const ni = netIncomeOf(actual)
      const budget = budgetCategoryTotals(db, prev.y, prev.m)
      const bni = budget ? netIncomeOf(budget) : null
      const vs = bni == null ? '' : ni >= bni ? `, ${money(ni - bni)} better than budget` : `, ${money(bni - ni)} short of budget`
      const tone: Tone = bni == null ? (ni >= 0 ? 'good' : 'concern') : ni >= bni ? 'good' : 'concern'
      facts.push({
        id: 'profit', section: 'lastmonth', tone, weight: bni ? Math.abs(ni - bni) / revenue : 0, roles: MONEY,
        text: ni >= 0 ? `${prevName} closed with a ${money(ni)} profit${vs}.` : `${prevName} closed with a ${money(ni)} loss${vs}.`,
        stat: {
          label: 'Profit', value: `${ni < 0 ? '−' : ''}${money(ni)}`, order: 1,
          note: bni == null ? undefined : ni >= bni ? `${money(ni - bni)} better than budget` : `${money(bni - ni)} short of budget`,
          dir: bni == null ? undefined : ni >= bni ? 'up' : 'down'
        }
      })

      const benches = db.prepare('SELECT category, target_pct AS t, warning_pct AS w FROM category_benchmarks').all() as { category: string, t: number, w: number }[]
      const costLine = (cat: 'cogs' | 'labor', label: string, order: number) => {
        const b = benches.find(x => x.category === cat)
        const pct = (actual[cat] ?? 0) / revenue
        if (!b || !(pct > 0)) return
        const d = pct - b.t
        const stat = (note: string, dir?: 'up' | 'down'): Stat => ({ label, value: pctOne(pct), note, dir, order })
        if (d <= 0) facts.push({ id: cat, section: 'lastmonth', tone: 'good', weight: -d, roles: MONEY, text: `${label} was ${pctOne(pct)} of sales in ${prevName}, within the ${pctOne(b.t)} target.`, stat: stat(`within ${pctOne(b.t)} target`) })
        else if (pct <= b.w) facts.push({ id: cat, section: 'lastmonth', tone: 'neutral', weight: d, roles: MONEY, text: `${label} was ${pctOne(pct)} of sales in ${prevName}, just above the ${pctOne(b.t)} target.`, stat: stat(`just above ${pctOne(b.t)} target`) })
        else facts.push({ id: cat, section: 'lastmonth', tone: 'concern', weight: d, roles: MONEY, text: `${label} was ${pctOne(pct)} of sales in ${prevName}, ${points(d)} above the ${pctOne(b.t)} target.`, stat: stat(`${points(d)} over ${pctOne(b.t)} target`, 'up') })
      }
      costLine('cogs', 'Food & drink cost', 2)
      costLine('labor', 'Labor cost', 5)
    }

    // Food and beverage cost, each over its own sales (food incl. events and catering), vs. the plan,
    // else the month before. Every role: staff see these instead of the cost-vs-target tiles; the owner
    // and GM see them beside the combined Food & drink tile (Kit, 2026-12-08).
    const before = prev.m === 1 ? { y: prev.y - 1, m: 12 } : { y: prev.y, m: prev.m - 1 }
    const beforeStart = `${before.y}-${pad(before.m)}-01`
    const beforeName = MONTH_NAMES[before.m - 1]!
    const lineCost = (id: string, label: string, noun: string, costs: string[], salesAccts: string[], order: number) => {
      const pctOf = (from: string, to: string, src: 'actual' | 'budget') => {
        const sales = sumByAccounts(db, salesAccts, from, to, src)
        return sales > 0 ? sumByAccounts(db, costs, from, to, src) / sales : null
      }
      const fc = pctOf(prevStart, prevEnd, 'actual')
      if (fc == null || !(fc > 0)) return
      const fcBefore = pctOf(beforeStart, monthEndIso(before.y, before.m), 'actual')
      const fcPlan = pctOf(prevStart, prevEnd, 'budget')
      const d = fcBefore != null ? fc - fcBefore : 0
      let text = `${label} came in at ${pctOne(fc)} of ${noun} sales in ${prevName}`
      if (fcBefore != null && Math.abs(d) >= 0.005) text += `, ${d < 0 ? 'down' : 'up'} from ${pctOne(fcBefore)} in ${beforeName}`
      else if (fcBefore != null) text += `, about the same as ${beforeName}`
      const vsPlan = fcPlan != null ? fc - fcPlan : 0
      if (fcPlan != null && Math.abs(vsPlan) >= 0.005) text += ` and ${vsPlan > 0 ? `${points(vsPlan)} above` : `${points(vsPlan)} under`} the ${pctOne(fcPlan)} planned`
      text += '.'
      // Judged against the plan when there is one, else against the month before.
      const gap = fcPlan != null ? vsPlan : d
      const tone: Tone = gap >= 0.01 ? 'concern' : gap <= -0.005 ? 'good' : 'neutral'
      const note = fcPlan != null
        ? (Math.abs(vsPlan) >= 0.005 ? `${points(vsPlan)} ${vsPlan > 0 ? 'over' : 'under'} ${pctOne(fcPlan)} plan` : `on the ${pctOne(fcPlan)} plan`)
        : fcBefore != null ? `${beforeName} was ${pctOne(fcBefore)}` : undefined
      const dir = Math.abs(gap) >= 0.005 ? (gap > 0 ? 'up' as const : 'down' as const) : undefined
      facts.push({ id, primary: true, section: 'lastmonth', tone, weight: Math.abs(vsPlan || d), roles: ALL, text, stat: { label, value: pctOne(fc), note, dir, order } })
    }
    lineCost('food-cost', 'Food cost', 'food', FOOD_COST_ACCOUNTS, FOOD_SALES_ACCOUNTS, 3)
    lineCost('beverage-cost', 'Beverage cost', 'beverage', BEVERAGE_COST_ACCOUNTS, BEVERAGE_SALES_ACCOUNTS, 4)
  }

  // ---- Cash and loans (owner only) ----
  if (cash) {
    const r = cash.reserve
    if (r && r.catchUpDate && r.catchUpDate > today && r.onPaceForCatchUp != null) {
      if (r.onPaceForCatchUp) {
        facts.push({ id: 'reserve', primary: true, section: 'cash', tone: 'good', weight: 1, roles: OWNER, text: `The loan reserve is on pace for the ${shortDate(r.catchUpDate)} catch-up payment of ${money(r.target)}.`, stat: { label: 'Loan reserve', value: 'On pace', note: `for ${money(r.target)} on ${shortDate(r.catchUpDate)}`, order: 1 } })
      } else {
        facts.push({ id: 'reserve', primary: true, section: 'cash', tone: 'concern', weight: 1, roles: OWNER, text: `The loan reserve is projected to come up about ${money(r.catchUpShortfall ?? 0)} short of the ${shortDate(r.catchUpDate)} catch-up payment of ${money(r.target)}; Cash & Loans shows the weekly amount that closes the gap.`, stat: { label: 'Loan reserve', value: `${money(r.catchUpShortfall ?? 0)} short`, note: `of ${money(r.target)} due ${shortDate(r.catchUpDate)}`, dir: 'down', order: 1 } })
      }
    }
    const due = cash.upcomingPayments.filter(p => p.date >= today && p.date <= addDays(today, 30))
    if (due.length) {
      const total = due.reduce((s, p) => s + p.total, 0)
      facts.push({ id: 'payments', section: 'cash', tone: 'neutral', weight: 0, roles: OWNER, text: `${money(total)} in loan payments ${due.length === 1 ? 'is' : 'are'} due over the next 30 days (${due.length} payment${due.length === 1 ? '' : 's'}).`, stat: { label: 'Loans due, 30 days', value: money(total), note: `${due.length} payment${due.length === 1 ? '' : 's'}`, order: 2 } })
    }
    const g = cash.giftCards
    if (g && g.sold > 0) {
      facts.push({ id: 'gift-cards', section: 'cash', tone: g.net > 0 ? 'good' : 'neutral', weight: 0, roles: OWNER, text: `Gift cards: ${money(g.sold)} sold since ${shortDate(g.startDate)}, ${money(g.net)} net of redemptions, an extra cushion beyond the loan reserve.`, stat: { label: 'Gift cards, net', value: money(g.net), note: `${money(g.sold)} sold since ${shortDate(g.startDate)}`, order: 3 } })
    }
  }

  // ---- Looking ahead: past the two weeks the night cards cover, special nights in the next month ----
  const when = (iso: string) => `${weekdayName(iso)}, ${shortDate(iso)}`
  let order = 0
  const cardsEnd = addDays(nextStart, 5)
  const aheadNights = [...planned.values()].filter(p => p.date > cardsEnd && p.date <= addDays(today, 31) && dow(p.date) !== 1).sort((a, b) => a.date.localeCompare(b.date))
  for (const p of aheadNights.slice(0, 4)) {
    const w = when(p.date)
    const note = p.note ? ` (${p.note})` : ''
    let base: string
    switch (p.kind) {
      case 'closed': base = `${w}: closed${p.holiday ? ` for ${p.holiday}` : ''}.`; break
      case 'offsite': base = `${w}: off-site event${note}, no dinner service.`; break
      case 'buyout': base = `${w}: buyout${note}.`; break
      case 'catering': base = `${w}: catering${note} alongside dinner.`; break
      default: base = `${w}: ${p.note ?? 'event night'}.`
    }
    const dollars = p.kind === 'buyout' ? p.expectedRevenue : p.eventRevenue
    const withMoney = dollars > 0 && p.kind !== 'closed' ? base.replace(/\.$/, `, ${money(dollars)} expected.`) : base
    facts.push({ id: `ahead-${p.date}`, section: 'ahead', tone: 'neutral', weight: 0, order: order++, roles: SALES, text: withMoney })
  }
  if (pace?.available && !paceFresh) {
    const why = pace.newestUploadDate
      ? `the ${shortDate(pace.newestUploadDate)} upload had only past dates; the newest with nights ahead is ${pace.staleDays} days old`
      : `the last is ${pace.staleDays} days old`
    facts.push({ id: 'pace-stale', section: 'ahead', tone: 'neutral', weight: 0, order: order++, roles: ALL, text: `Bookings are left off the nights ahead until a fresh OpenTable upload (${why}).` })
  }

  const closures = db.prepare('SELECT name, closed_dows AS dows, closed_from AS fromDate FROM capacity_areas WHERE closed_dows IS NOT NULL AND closed_dows != \'\' AND closed_from > ? AND closed_from <= ?')
    .all(today, addDays(today, 30)) as { name: string, dows: string, fromDate: string }[]
  const dayPlural = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
  for (const c of closures) {
    const days = c.dows.split(',').map(s => dayPlural[Number(s.trim())]).filter(Boolean) as string[]
    const name = c.name.split(' ').map(w => cap(w)).join(' ').replace(/^Chefs Counter$/, 'Chef’s Counter')
    facts.push({ id: `closure-${c.name}`, section: 'ahead', tone: 'neutral', weight: 0, order: order++, roles: ALL, text: `${name} closes on ${listJoin(days)} starting ${shortDate(c.fromDate)}.` })
  }

  // ---- Role filter FIRST, then everything is assembled from what's left ----
  const roleFacts = facts.filter(f => f.roles.includes(role))
  // Sales first (Kit, 2026-11-19): when a week's dine-in sales are on or above goal, all is good, so
  // its guest and spend concerns are calmed or dropped. Only roles that see the sales fact are affected.
  const SALES_FACT: Record<'thisweek' | 'week', string> = { thisweek: 'tw-sales', week: 'sales' }
  const salesOk = (section: SectionKey) => {
    if (section !== 'thisweek' && section !== 'week') return false
    const sf = roleFacts.find(f => f.id === SALES_FACT[section])
    return !!sf && sf.tone !== 'concern'
  }
  const visible: Fact[] = roleFacts.flatMap((f) => {
    if (f.tone !== 'concern' || !f.salesSide || !salesOk(f.section)) return [f]
    // A calmed tile stays (as a plain neutral number); a calmed sentence without a calm version is dropped.
    if (!f.calm && !f.stat) return []
    return [{ ...f, tone: 'neutral' as const, weight: 0, text: f.calm ?? f.text, headline: undefined, stat: f.stat && { ...f.stat, ...f.calmStat } }]
  })
  const toneRank: Record<Tone, number> = { good: 0, neutral: 1, concern: 2 }
  // Facts with a stat become tiles in a fixed order; the rest stay sentences.
  const statsOf = (key: SectionKey): StatOut[] => visible
    .filter(f => f.section === key && f.stat)
    .map((f) => {
      const { order, ...st } = f.stat!
      return { _o: order, out: { ...st, tone: f.tone } }
    })
    .sort((a, b) => a._o - b._o)
    .map(x => x.out)
  const sorted = (key: SectionKey) => visible
    .filter(f => f.section === key && !f.stat)
    .sort((a, b) => key === 'ahead'
      ? (a.order ?? 0) - (b.order ?? 0)
      : toneRank[a.tone] - toneRank[b.tone] || Number(!!b.primary) - Number(!!a.primary) || b.weight - a.weight)

  const link = (to: string, label: string) => (roleCanViewPage(role, to) ? { to, label } : null)
  const sectionDefs: { key: SectionKey, title: string, link: { to: string, label: string } | null }[] = [
    { key: 'month', title: `${monthName} so far`, link: link('/budget', 'Budget Check') },
    { key: 'ahead', title: 'Further ahead', link: null },
    { key: 'lastmonth', title: `${prevName} results`, link: link('/pl', 'Profit & Loss') },
    { key: 'cash', title: 'Cash and loans', link: link('/cashflow', 'Cash & Loans') }
  ]
  const sections = sectionDefs
    .map(s => ({ ...s, stats: statsOf(s.key), items: sorted(s.key).map(f => ({ tone: f.tone, text: f.text })) }))
    .filter(s => s.items.length > 0 || s.stats.length > 0)

  // Headlines. With a sales fact: sales vs. goal leads; on/above goal it's good news only,
  // short of goal it is explained by the week's reasons (fewer guests, lower spend). Without one
  // (sales not synced yet): the biggest good news first, then the biggest concern.
  const headlineFor = (key: 'thisweek' | 'week') => {
    const sales = visible.find(f => f.id === SALES_FACT[key])
    if (sales?.tone === 'concern') {
      const reasons = visible.filter(f => f.section === key && f.tone === 'concern' && f.reason).sort((a, b) => b.weight - a.weight).map(f => f.reason!)
      const why = reasons.length ? `, with ${listJoin(reasons)}` : ''
      return key === 'thisweek' ? `A slower start to the week: ${sales.headline}${why}.` : `A quieter week: ${sales.headline}${why}.`
    }
    const hs = visible.filter(f => f.section === key && f.headline)
    const good = hs.filter(f => f.tone === 'good').sort((a, b) => Number(b === sales) - Number(a === sales) || b.weight - a.weight)
    const concern = hs.filter(f => f.tone === 'concern').sort((a, b) => b.weight - a.weight)
    if (key === 'thisweek') {
      if (good[0] && concern[0]) return `So far this week, ${good[0].headline}, though ${concern[0].headline}.`
      if (good[0]) return `A good start to the week: ${good[0].headline}${good[1] ? ` and ${good[1].headline}` : ''}.`
      if (concern[0]) return `A slower start to the week: ${concern[0].headline}.`
      return 'A steady start to the week, close to what’s expected so far.'
    }
    if (good[0] && concern[0]) return `${cap(good[0].headline!)} last week, though ${concern[0].headline}.`
    if (good[0]) return `A good week: ${good[0].headline}${good[1] ? ` and ${good[1].headline}` : ''}.`
    if (concern[0]) return `A quieter week: ${concern[0].headline}.`
    return 'A steady week, in line with recent weeks.'
  }
  const range = (from: string, to: string) => (from === to ? `${weekdayName(from).slice(0, 3)}, ${shortDate(from)}` : `${shortDate(from)} – ${shortDate(to)}`)
  const weeks: WeekBlock[] = []
  if (thisWeek) {
    const startsWhen = today === thisWeek.start ? 'tonight' : today < thisWeek.start ? 'tomorrow' : null
    weeks.push({
      key: 'thisweek', kind: 'current',
      pill: thisWeek.started ? 'In progress' : startsWhen ? `Starts ${startsWhen}` : 'In progress',
      title: thisWeek.started ? `This week so far (${range(thisWeek.start, thisWeek.through)})` : `This week (${range(thisWeek.start, thisWeek.end)})`,
      start: thisWeek.start, end: thisWeek.end,
      headline: thisWeek.started
        ? headlineFor('thisweek')
        : `${startsWhen ? `A new week starts ${startsWhen}` : 'No night of this week has synced yet'}${thisWeekGoal > 0 ? `, with a ${money(thisWeekGoal)} dine-in goal` : ''}.`,
      link: null,
      nights: thisWeek.cards, stats: statsOf('thisweek'), items: sorted('thisweek').map(f => ({ tone: f.tone, text: f.text }))
    })
  }
  weeks.push({
    key: 'nextweek', kind: 'future', pill: 'Coming up',
    title: `Next week (${range(nextStart, addDays(nextStart, 5))})`, start: nextStart, end: addDays(nextStart, 5),
    headline: null, link: null,
    nights: nextCards, stats: statsOf('nextweek'), items: sorted('nextweek').map(f => ({ tone: f.tone, text: f.text }))
  })
  if (week) {
    weeks.push({
      key: 'week', kind: 'past', pill: 'Complete', title: `Last week (${range(week.start, week.end)})`, start: week.start, end: week.end,
      headline: headlineFor('week'), link: link('/pl/revenue-calendar', 'Daily Results'),
      nights: null, stats: statsOf('week'), items: sorted('week').map(f => ({ tone: f.tone, text: f.text }))
    })
  }

  return { today, toastThrough, salesThrough, weeks, notices, sections }
}
