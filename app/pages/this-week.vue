<script setup lang="ts">
import site from '~/config/site.json'

// Home › Nights (route /this-week): night by night. Last night, then this week, next week and last
// week as panels with the same look as Summary (shared styles in main.css): the live week on the blue
// wash, the week to come open with a dashed edge, the finished week on the warm grey. Past nights
// show sales vs. their goal; nights to come show their goal and OpenTable bookings vs. the usual pace.
// "This week" is the week of the next night to come, so once Sunday is synced the page has moved on
// (Kit, 2026-12-07). Month/year money lives on Budget Check; Summary has the sentences.
useHead({ title: `${site.restaurantName} — Nights` })

const { isOwner } = useMe()
// Dev only: ?asOf=YYYY-MM-DD shows the page as if that night were the last one synced (the route ignores it in production).
const route = useRoute()
const devAsOf = import.meta.dev && typeof route.query.asOf === 'string' ? route.query.asOf : null
const { data, pending, error, refresh } = await useFetch('/api/dashboard', { lazy: true, query: devAsOf ? { asOf: devAsOf } : {} })

type PaceNight = {
  date: string, daysOut: number, inUpload: boolean, booked: number | null, typicalBooked: number | null,
  weekdayAvgCovers: number | null, historyNights: number, pace: number | null, estimate: number | null,
  special: { kind: 'buyout' | 'closed' | 'offsite' | 'event' | 'catering', expectedRevenue: number, note: string | null } | null
}
type BookingPace =
  | { available: false, reason: string }
  | { available: true, snapshotDate: string, snapshotTime: string, uploadedThrough: string, staleDays: number,
      staleAfterDays: number, estimateMaxDaysOut: number, nights: PaceNight[] }
// Fetched apart from the dashboard so a missing reservations table can't break the rest of the page.
const { data: bookingPace } = await useFetch<BookingPace>('/api/booking-pace', { lazy: true, query: { nights: 14 } })
const paceByDate = computed(() => new Map(bookingPace.value?.available ? bookingPace.value.nights.map(n => [n.date, n]) : []))

// ---- dates (ISO strings, formatted in UTC so a browser west of UTC doesn't roll back a day) ----
const parseIso = (s: string) => new Date(`${s}T00:00:00Z`)
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => parseIso(s).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const weekdayDate = (s: string) => fmt(s, { weekday: 'short', month: 'short', day: 'numeric' })
const monthDay = (s: string) => fmt(s, { month: 'short', day: 'numeric' })
function addDays(iso: string, n: number) {
  const d = parseIso(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const today = devAsOf ? addDays(devAsOf, 1) : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
function weekRange(days: { date: string }[]) {
  const a = days[0]!.date, b = days[days.length - 1]!.date
  return a.slice(5, 7) === b.slice(5, 7) ? `${monthDay(a)} – ${parseIso(b).getUTCDate()}` : `${monthDay(a)} – ${monthDay(b)}`
}
function formatSnapshot(date: string, time: string) {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return `${weekdayDate(date)}, ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

const money = (n: number) => `$${Math.round(n).toLocaleString()}`
const moneyK = (n: number) => Math.abs(n) >= 10000 ? `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : money(n)
const pctOff = (actual: number, target: number) => Math.round((actual / target - 1) * 100)

type Tone = 'good' | 'concern' | 'neutral'
type Stat = { label: string, value: string, note?: string, mark?: string, tone: Tone }
// Actual vs. a target as a tile note: ✓ at or above, ▼ below (never color alone).
function vsTarget(actual: number, target: number | null | undefined, noun: string): Pick<Stat, 'note' | 'mark' | 'tone'> {
  if (!target || !(target > 0)) return { tone: 'neutral' }
  const p = pctOff(actual, target)
  if (p >= 0) return { tone: 'good', mark: '✓', note: `${p > 0 ? `${p}% over` : 'right on'} ${noun}` }
  return { tone: 'concern', mark: '▼', note: `${-p}% under ${noun}` }
}

const MIN_TYPICAL_FOR_CHIP = 5
// ---- booking pace: booked now ÷ typically booked at this distance out for the weekday ----
function paceMark(ratio: number | null): { mark: string, label: string, tone: Tone, cls: string } | null {
  if (ratio == null) return null
  if (ratio >= 1.1) return { mark: '▲', label: 'Ahead', tone: 'good', cls: 'good' }
  if (ratio >= 0.9) return { mark: '✓', label: 'On pace', tone: 'good', cls: 'good' }
  if (ratio >= 0.75) return { mark: '▼', label: 'Behind', tone: 'concern', cls: 'warning' }
  return { mark: '▼', label: 'Well behind', tone: 'concern', cls: 'serious' }
}
function specialChip(n: PaceNight): { cls: string, label: string } | null {
  if (!n.special) return null
  const amount = n.special.expectedRevenue > 0 ? ` · ${moneyK(n.special.expectedRevenue)}` : ''
  switch (n.special.kind) {
    case 'buyout': return { cls: 'event', label: `★ Buyout${amount}` }
    case 'event': return { cls: 'event', label: `★ Event${amount}` }
    case 'offsite': return { cls: 'neutral', label: '◦ Off-site, no dinner' }
    case 'catering': return { cls: 'event', label: '★ Catering' }
    default: return { cls: 'neutral', label: '◦ Closed' }
  }
}

// ---- weeks ----
type Day = {
  date: string, hasHappened: boolean, eventNight: boolean, eventRevenue: number,
  actualRevenue: number | null, actualCovers: number | null, dollarTarget: number | null, coversTarget: number | null
}
type WeekData = { days: Day[], toDate: { actualRevenue: number, eventRevenue: number, targetRevenue: number, actualCovers: number, targetCovers: number }, fullWeekTarget: number }

function bookingStat(days: Day[]): Stat | null {
  let booked = 0, typical = 0, nights = 0
  for (const d of days) {
    const p = paceByDate.value.get(d.date)
    if (d.hasHappened || !p || p.special || p.booked == null || p.typicalBooked == null) continue
    booked += p.booked; typical += p.typicalBooked; nights++
  }
  if (!nights) return null
  const pm = paceMark(typical > 0 ? booked / typical : null)
  return {
    label: `Booked so far (${nights} night${nights === 1 ? '' : 's'})`,
    value: booked.toLocaleString(),
    tone: pm?.tone ?? 'neutral',
    mark: pm?.mark,
    note: `${pm ? `${pm.label}, ` : ''}usually ${typical.toLocaleString()} by now`
  }
}

type Panel = { key: string, kind: 'current' | 'future' | 'past', title: string, pill: string, week: WeekData, stats: Stat[] }
const panels = computed<Panel[]>(() => {
  const wt = data.value?.weeklyTargets
  if (!wt) return []
  const out: Panel[] = []
  const goal = (w: WeekData) => wt.benchmarkAmount ? w.fullWeekTarget : null

  // This week: sales and guests so far (once a night of it is in), plus bookings for the nights left.
  const tw = wt.thisWeek as WeekData
  const started = tw.days.some(d => d.hasHappened)
  const twStats: Stat[] = []
  if (started) {
    twStats.push({ label: 'Dine-in sales so far', value: moneyK(tw.toDate.actualRevenue), ...vsTarget(tw.toDate.actualRevenue, wt.benchmarkAmount ? tw.toDate.targetRevenue : null, 'goal so far') })
    if (tw.toDate.actualCovers > 0) twStats.push({ label: 'Guests so far', value: tw.toDate.actualCovers.toLocaleString(), ...vsTarget(tw.toDate.actualCovers, tw.toDate.targetCovers, 'expected') })
  }
  const twBook = bookingStat(tw.days)
  if (twBook) twStats.push(twBook)
  const twGoal = goal(tw)
  if (twGoal) twStats.push({ label: 'Week goal', value: moneyK(twGoal), tone: 'neutral', note: 'Dine-in sales, Tue–Sun' })
  out.push({ key: 'this', kind: 'current', title: `This week · ${weekRange(tw.days)}`, pill: started ? 'In progress' : 'Starts Tuesday', week: tw, stats: twStats })

  // Next week: its goal and how the book looks.
  const nw = wt.nextWeek as WeekData
  const nwStats: Stat[] = []
  const nwBook = bookingStat(nw.days)
  if (nwBook) nwStats.push(nwBook)
  const nwGoal = goal(nw)
  if (nwGoal) nwStats.push({ label: 'Week goal', value: moneyK(nwGoal), tone: 'neutral', note: 'Dine-in sales, Tue–Sun' })
  out.push({ key: 'next', kind: 'future', title: `Next week · ${weekRange(nw.days)}`, pill: 'Coming up', week: nw, stats: nwStats })

  // Last week: how it finished.
  const lw = wt.lastWeek as WeekData
  const lwStats: Stat[] = [{ label: 'Dine-in sales', value: moneyK(lw.toDate.actualRevenue), ...vsTarget(lw.toDate.actualRevenue, goal(lw), 'goal') }]
  if (lw.toDate.actualCovers > 0) lwStats.push({ label: 'Guests', value: lw.toDate.actualCovers.toLocaleString(), ...vsTarget(lw.toDate.actualCovers, lw.toDate.targetCovers, 'expected') })
  if (lw.toDate.actualCovers > 0) lwStats.push({ label: 'Spend per guest', value: `$${Math.round(lw.toDate.actualRevenue / lw.toDate.actualCovers)}`, tone: 'neutral', note: wt.avgSpendPerCover ? `typical $${Math.round(wt.avgSpendPerCover)}` : undefined })
  out.push({ key: 'last', kind: 'past', title: `Last week · ${weekRange(lw.days)}`, pill: 'Complete', week: lw, stats: lwStats })
  return out
})

// ---- one night tile ----
type Tile = {
  date: string, day: string, dateLabel: string, tag: string | null,
  cls: string, value: string, valueCls?: string, mark?: string, line?: string,
  chip?: { cls: string, label: string }, subs: string[]
}
function tileFor(d: Day): Tile {
  const base = {
    date: d.date,
    day: fmt(d.date, { weekday: 'short' }),
    dateLabel: monthDay(d.date),
    tag: d.date === today ? 'Tonight' : d.date === addDays(today, 1) ? 'Tomorrow' : null,
    subs: [] as string[]
  }
  const goalLine = d.dollarTarget != null ? `Goal ${money(d.dollarTarget)}${d.coversTarget != null ? ` · ${d.coversTarget} guests` : ''}` : null
  if (d.hasHappened) {
    const guests = d.actualCovers != null ? `${d.actualCovers} guests` : null
    if (d.eventNight) {
      return { ...base, cls: 'is-event', value: money(d.eventRevenue + (d.actualRevenue ?? 0)), chip: { cls: 'event', label: '★ Event night' }, subs: [guests].filter(Boolean) as string[] }
    }
    if (d.actualRevenue == null && d.actualCovers == null) return { ...base, cls: 'is-neutral', value: '—', subs: ['No sales synced'] }
    const vs = vsTarget(d.actualRevenue ?? 0, d.dollarTarget, 'goal')
    return {
      ...base,
      cls: vs.tone === 'good' ? 'is-good' : vs.tone === 'concern' ? 'is-warning' : 'is-neutral',
      value: money(d.actualRevenue ?? 0),
      mark: vs.mark,
      line: vs.note,
      valueCls: vs.tone,
      subs: [[guests, d.dollarTarget != null ? `goal ${money(d.dollarTarget)}` : null].filter(Boolean).join(' · ')].filter(Boolean)
    }
  }
  if (d.date < today) return { ...base, cls: 'is-upcoming', value: '—', subs: ['Not synced yet'] }

  const p = paceByDate.value.get(d.date)
  const cls = base.tag === 'Tonight' ? 'is-upcoming tonight' : 'is-upcoming'
  if (p?.special) {
    return { ...base, cls, value: p.booked ? `${p.booked} booked` : '', chip: specialChip(p) ?? undefined, subs: [p.special.note].filter(Boolean) as string[] }
  }
  if (p?.booked != null) {
    const noneBooked = p.booked === 0 && (p.typicalBooked ?? 0) >= 10
    // A chip only once the weekday usually has a few on the book by now; 2 vs. "usually 1" is noise.
    const pm = noneBooked || (p.typicalBooked ?? 0) < MIN_TYPICAL_FOR_CHIP ? null : paceMark(p.pace)
    const subs: string[] = []
    if (p.estimate != null) subs.push(`Expect ~${p.estimate} guests`)
    if (goalLine) subs.push(goalLine)
    return {
      ...base, cls,
      value: `${p.booked} booked`,
      chip: noneBooked ? { cls: 'warning', label: '⚠ None booked' } : pm ? { cls: pm.cls, label: `${pm.mark} ${pm.label}` } : undefined,
      line: p.typicalBooked != null ? `usually ${p.typicalBooked} by now` : undefined,
      subs
    }
  }
  return { ...base, cls, value: d.dollarTarget != null ? money(d.dollarTarget) : '—', valueCls: 'quiet', subs: [d.coversTarget != null ? `goal · ${d.coversTarget} guests` : 'goal'] }
}

// ---- last night (the latest synced night we were open) ----
const lastNight = computed(() => {
  const ln = data.value?.lastNight
  const t = data.value?.toast
  if (!ln) return null
  const wt = data.value?.weeklyTargets
  const day = [...(wt?.lastWeek.days ?? []), ...(wt?.thisWeek.days ?? [])].find(d => d.date === ln.date)
  const stats: Stat[] = []
  if (t) stats.push({ label: 'Guests', value: t.covers.toLocaleString(), ...vsTarget(t.covers, day?.eventNight ? null : ln.coversTarget, 'expected') })
  if (day?.eventNight) stats.push({ label: 'Sales', value: money(ln.revenue ?? 0), tone: 'neutral', mark: '★', note: 'Event night' })
  else if (ln.coreRevenue != null) stats.push({ label: 'Dine-in sales', value: money(ln.coreRevenue), ...vsTarget(ln.coreRevenue, wt?.benchmarkAmount ? ln.dollarTarget : null, 'goal') })
  if (t) {
    stats.push({ label: 'Labor hours', value: t.laborHours.toFixed(1), tone: 'neutral' })
    if (t.laborHours > 0) stats.push({ label: 'Sales per labor hour', value: `$${((ln.revenue ?? 0) / t.laborHours).toFixed(0)}`, tone: 'neutral', note: `on ${money(ln.revenue ?? 0)} total sales` })
  }
  return { date: ln.date, stats, toastSynced: !!t }
})

const staleBooking = computed(() => bookingPace.value?.available && bookingPace.value.staleDays >= bookingPace.value.staleAfterDays ? bookingPace.value.staleDays : null)
</script>

<template>
  <div>
    <div v-if="pending && !data" class="state-note">Loading…</div>
    <div v-else-if="error" class="note-card">
      <span class="chip critical">Couldn't load this page</span>
      <span class="quiet">{{ error.message }}</span>
    </div>
    <div v-else-if="!data?.asOfDate" class="note-card">
      <span class="chip warning">No synced data yet</span>
    </div>

    <template v-else>
      <PageHeader page-name="Nights" description="Last night, this week and the next two weeks, night by night" :as-of-label="weekdayDate(data.asOfDate)" @synced="refresh()" />

      <div class="nights-page">
        <div v-if="staleBooking" class="notice">
          <span class="chip warning">⚠ Bookings {{ staleBooking }} days old</span>
          <span>Upload a fresh OpenTable export on <NuxtLink v-if="isOwner" to="/reservations">Reservations</NuxtLink><template v-else>Reservations</template>.</span>
        </div>

        <!-- Last night -->
        <section v-if="lastNight" class="week-panel last-night">
          <div class="panel-head">
            <div class="week-title">
              <h2>{{ lastNight.date === data.asOfDate ? 'Last night' : 'Last night open' }} · {{ weekdayDate(lastNight.date) }}</h2>
            </div>
          </div>
          <div v-if="lastNight.stats.length" class="stats four">
            <div v-for="st in lastNight.stats" :key="st.label" :class="['stat', st.tone]">
              <span class="stat-label">{{ st.label }}</span>
              <span class="stat-value">{{ st.value }}</span>
              <span v-if="st.note" class="stat-note"><span v-if="st.mark" class="stat-mark" aria-hidden="true">{{ st.mark }}</span>{{ st.note }}</span>
            </div>
          </div>
          <p v-if="!lastNight.toastSynced" class="quiet">Toast guests and hours for this night aren't synced yet.</p>
        </section>

        <!-- This week, next week, last week -->
        <section v-for="p in panels" :key="p.key" :class="['week-panel', p.kind]">
          <div class="panel-head">
            <div class="week-title">
              <h2>{{ p.title }}</h2>
              <span v-if="p.kind === 'current'" class="week-pill live"><span v-if="p.pill === 'In progress'" class="live-dot" aria-hidden="true" />{{ p.pill }}</span>
              <span v-else :class="['week-pill', p.kind === 'future' && 'future']">{{ p.pill }}</span>
            </div>
            <NuxtLink v-if="p.kind === 'past'" to="/pl/revenue-calendar" class="more">Daily Results →</NuxtLink>
          </div>

          <div v-if="p.stats.length" class="stats">
            <div v-for="st in p.stats" :key="st.label" :class="['stat', st.tone]">
              <span class="stat-label">{{ st.label }}</span>
              <span class="stat-value">{{ st.value }}</span>
              <span v-if="st.note" class="stat-note"><span v-if="st.mark" class="stat-mark" aria-hidden="true">{{ st.mark }}</span>{{ st.note }}</span>
            </div>
          </div>

          <div class="night-row" role="list">
            <div v-for="t in p.week.days.map(tileFor)" :key="t.date" :class="['night', t.cls]" role="listitem">
              <div class="night-head">
                <span class="night-day">{{ t.day }}</span>
                <span class="night-date">{{ t.dateLabel }}</span>
                <span v-if="t.tag" class="night-tag">{{ t.tag }}</span>
              </div>
              <div v-if="t.value" :class="['night-value', t.valueCls]">{{ t.value }}</div>
              <span v-if="t.chip" :class="['chip', t.chip.cls]">{{ t.chip.label }}</span>
              <div v-if="t.line" :class="['night-line', t.valueCls]"><span v-if="t.mark" class="night-mark" aria-hidden="true">{{ t.mark }}</span>{{ t.line }}</div>
              <div v-for="s in t.subs" :key="s" class="night-sub">{{ s }}</div>
            </div>
          </div>
        </section>

        <!-- One line each: how goals and "usually" are worked out. -->
        <div class="footnotes">
          <p v-if="data.weeklyTargets?.benchmarkAmount">
            Night goals split the {{ money(data.weeklyTargets.benchmarkAmount) }} weekly goal by each weekday's usual share<template v-if="data.weeklyTargets.avgSpendPerCover">; guest goals assume ${{ Math.round(data.weeklyTargets.avgSpendPerCover) }} a guest</template>.
            <NuxtLink v-if="isOwner" to="/settings">Change the goal</NuxtLink>
          </p>
          <p v-else-if="isOwner">Set a weekly sales goal in <NuxtLink to="/settings">Settings</NuxtLink> to see a goal for each night.</p>
          <p v-if="bookingPace?.available">
            OpenTable bookings as of {{ formatSnapshot(bookingPace.snapshotDate, bookingPace.snapshotTime) }}; "usually" is the same weekday's last 6 nights at the same days out.
          </p>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }
.note-card { background: var(--surface); border: 1px solid var(--hair); border-radius: 18px; padding: 14px 18px; display: flex; gap: 10px; align-items: center; }
.quiet { font-size: 12.5px; color: var(--ink-3); margin: 0; }
.nights-page { display: flex; flex-direction: column; gap: 18px; max-width: 1180px; }
.nights-page > .week-panel { display: block; margin: 0; } /* undo the global section shell */
.notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2); }

.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
.panel-head h2 { font-size: 13px; font-weight: 700; margin: 0; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.05em; }
.week-panel.current .panel-head h2 { color: var(--accent-text); }
.more { font-size: 12.5px; font-weight: 600; color: var(--accent-text); text-decoration: none; white-space: nowrap; }
.more:hover { text-decoration: underline; }

/* Last night: a plain white card, tiles on the page tone so they read as one group. */
.week-panel.last-night { background: var(--surface); box-shadow: var(--card-shadow); }
.last-night .stat { background: var(--page); box-shadow: none; }
.stats.four { grid-template-columns: repeat(4, minmax(0, 1fr)); margin-bottom: 0; }
.stats { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }

/* Night tiles: Tue–Sun in the same columns in every week, so a weekday lines up down the page.
   A past night is tinted by how it went (always with its ✓ ▼ mark); a night to come is open. */
.night-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.night {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 14px; padding: 10px 11px 11px;
  display: flex; flex-direction: column; gap: 4px; min-width: 0;
}
.night.is-good { background: color-mix(in srgb, var(--good) 10%, var(--surface)); border-color: transparent; }
.night.is-warning { background: color-mix(in srgb, var(--warning) 10%, var(--surface)); border-color: transparent; }
.night.is-event { background: color-mix(in srgb, var(--accent) 8%, var(--surface)); border-color: transparent; }
.night.is-neutral { background: var(--surface); }
.night.is-upcoming { background: var(--surface); }
.week-panel.future .night.is-upcoming { background: transparent; border-style: dashed; border-color: color-mix(in srgb, var(--ink) 16%, transparent); }
.night.tonight { border: 1.5px solid var(--accent); }
.night-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.night-day { font-size: 11px; font-weight: 700; color: var(--ink-3); letter-spacing: 0.05em; text-transform: uppercase; }
.night-date { font-size: 11px; color: var(--ink-3); }
.night-tag { font-size: 10.5px; font-weight: 700; color: var(--accent-text); margin-left: auto; }
.night-value { font-size: 18px; font-weight: 750; color: var(--ink); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.night-value.quiet { color: var(--ink-2); font-weight: 650; }
.night-line { font-size: 12px; font-weight: 600; color: var(--ink-2); }
.night-line.good { color: var(--good-text); }
.night-line.concern { color: var(--warning-text); }
.night-mark { margin-right: 4px; }
.night-sub { font-size: 11.5px; color: var(--ink-3); line-height: 1.35; overflow-wrap: anywhere; }
.night .chip { align-self: flex-start; white-space: normal; }
.chip.event { color: var(--ink); background: color-mix(in srgb, var(--accent) 22%, var(--surface-alt)); }
.chip.neutral { color: var(--ink-2); background: var(--surface-alt); }

.footnotes { display: flex; flex-direction: column; gap: 4px; }
.footnotes p { margin: 0; font-size: 12px; color: var(--ink-3); line-height: 1.5; }

@media (max-width: 900px) {
  .night-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .stats, .stats.four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
