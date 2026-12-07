<script setup lang="ts">
import site from '~/config/site.json'
import { paceStatus } from '~/composables/useBudgetData'

useHead({ title: `${site.restaurantName} — Nights` })

const { isOwner } = useMe()
const { data, pending, error, refresh } = await useFetch('/api/dashboard', { lazy: true })

// Next 7 nights booking pace (server/api/booking-pace.get.ts). Fetched apart from
// the Dashboard data so a missing reservations table can't break the rest of the page.
type PaceNight = {
  date: string, daysOut: number, inUpload: boolean, booked: number | null, typicalBooked: number | null,
  weekdayAvgCovers: number | null, historyNights: number, pace: number | null, estimate: number | null,
  special: { kind: 'buyout' | 'closed' | 'offsite' | 'event' | 'catering', expectedRevenue: number, note: string | null } | null
}
// A dated special night (entered on the Revenue tab) replaces the pace chip/estimate.
function specialChip(n: PaceNight): { cls: string, label: string } | null {
  if (!n.special) return null
  const amount = n.special.expectedRevenue > 0 ? ` · $${Math.round(n.special.expectedRevenue).toLocaleString()}` : ''
  switch (n.special.kind) {
    case 'buyout': return { cls: 'event', label: `★ Buyout${amount}` }
    case 'event': return { cls: 'event', label: `★ Event night${amount}` }
    case 'offsite': return { cls: 'neutral', label: '◦ Off-site event — no dinner service' }
    case 'catering': return { cls: 'event', label: '★ Catering' }
    default: return { cls: 'neutral', label: '◦ Closed' }
  }
}
type BookingPace =
  | { available: false, reason: string }
  | { available: true, snapshotDate: string, snapshotTime: string, uploadedThrough: string, staleDays: number,
      staleAfterDays: number, estimateMaxDaysOut: number, nights: PaceNight[] }
const { data: bookingPace } = await useFetch<BookingPace>('/api/booking-pace', { lazy: true })

// Pace = booked now / typical booked at this distance out for the weekday.
// Icon + label on every chip, never color alone.
function paceChip(n: PaceNight): { cls: string, label: string } | null {
  if (n.booked == null) return null
  if (n.booked === 0 && (n.typicalBooked ?? 0) >= 10) return { cls: 'warning', label: '⚠ No bookings — closed?' }
  if (n.pace == null) return null
  if (n.pace >= 1.1) return { cls: 'good', label: '▲ Ahead of pace' }
  if (n.pace >= 0.9) return { cls: 'good', label: '✓ On pace' }
  if (n.pace >= 0.75) return { cls: 'warning', label: '▼ Behind pace' }
  return { cls: 'serious', label: '▼ Well behind pace' }
}
function formatSnapshot(date: string, time: string) {
  const [h = 0, m = 0] = time.split(':').map(Number)
  const t = `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
  return `${formatWeekdayDate(date)}, ${t}`
}

// ---- date/time formatting (all daily_line_items dates are UTC-anchored
// ISO strings, e.g. '2026-07-27' — parsed/formatted in UTC throughout so a
// browser west of UTC doesn't roll the displayed date back a day) --------
function parseIsoDate(s: string) {
  return new Date(`${s}T00:00:00Z`)
}
function formatLongDate(s: string) {
  return parseIsoDate(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
function formatWeekdayDate(s: string, includeYear = false) {
  const d = parseIsoDate(s)
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
  const month = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
  return `${weekday}, ${month} ${d.getUTCDate()}${includeYear ? ` ${d.getUTCFullYear()}` : ''}`
}
const paceLabel = (status: string) => status === 'good' ? 'Ahead of pace' : 'Behind pace'

// ---- last night: still needed for Sales / Labor Hour, moved lower on the
// page 2026-08-19 when Net Income / Last Night vs. History / Covers / Avg
// Check were replaced by the Weekly Performance section below. ------------
const lastNightRevenue = computed(() => data.value?.lastNight.revenue ?? 0)

// Toast POS metrics (covers, labor hours) — real data as of the nightly
// sync's Toast step (server/utils/toast-metrics-sync.ts), null if last
// night's date hasn't synced yet (Toast not configured, or the sync ran
// before it was). Revenue still comes from QBO, not Toast, matching how
// this app treats Toast as a guest-count/labor-hours source only, not a
// second revenue feed.
const toastSynced = computed(() => data.value?.toast != null)
const lastNightLaborHours = computed(() => data.value?.toast?.laborHours ?? null)
const salesPerLaborHour = computed(() => lastNightLaborHours.value ? lastNightRevenue.value / lastNightLaborHours.value : null)

// ---- Weekly Performance: day-specific targets scaled from a single
// editable weekly benchmark by the real weekday revenue pattern — see
// server/api/dashboard.get.ts's weeklyTargets computation. Added 2026-08-19,
// replacing the old Net Income / Last Night vs. History / Covers / Avg
// Check cards at the user's request.
const weeklyTargets = computed(() => data.value?.weeklyTargets ?? null)

function dayStatus(d: { hasHappened: boolean, eventNight: boolean, dollarTarget: number | null, actualRevenue: number | null }): string | null {
  if (!d.hasHappened || d.eventNight || d.dollarTarget == null || !(d.dollarTarget > 0) || d.actualRevenue == null) return null
  return paceStatus((d.actualRevenue / d.dollarTarget) * 100, 100, 'higher-is-better')
}
function dayStatusLabel(status: string | null): string {
  if (status === null) return 'No data yet'
  return status === 'good' ? 'Hit target' : 'Below target'
}
const eventNightsThisWeek = computed(() => weeklyTargets.value?.thisWeek.days.filter(d => d.eventNight) ?? [])
const weekToDateStatus = computed(() => {
  const wt = weeklyTargets.value
  if (!wt || !wt.benchmarkAmount || !(wt.thisWeek.toDate.targetRevenue > 0)) return null
  return paceStatus((wt.thisWeek.toDate.actualRevenue / wt.thisWeek.toDate.targetRevenue) * 100, 100, 'higher-is-better')
})

// The weekly goal itself is edited in Settings › Targets & Alert Levels (moved 2026-11-08).
</script>

<template>
  <div>
    <div v-if="pending" class="state-note">Loading dashboard…</div>
    <div v-else-if="error" class="drill-card">
      <span class="chip critical">Couldn't load dashboard data</span>
      <span class="quiet-note">{{ error.message }}</span>
    </div>
    <div v-else-if="!data?.asOfDate" class="drill-card">
      <span class="chip warning">No synced data yet</span>
      <span class="quiet-note">Run a QuickBooks sync (POST /api/qbo/sync) to pull in P&amp;L data before this page has anything to show.</span>
    </div>

    <template v-else>
      <PageHeader
        page-name="Nights"
        :description="`This week night by night, last night, and the next 7 nights · through ${formatLongDate(data.asOfDate)}`"
        :as-of-label="formatWeekdayDate(data.asOfDate)"
        @synced="refresh()"
      />

      <!-- Are we tracking toward a real weekly revenue goal, day by day? -->
      <section v-if="weeklyTargets">
        <div class="section-label">This Week's Targets — day-specific goals, scaled from your weekly revenue goal by the real weekday pattern</div>

        <div class="hero-row single">
          <div class="hero-card anchor">
            <div class="hero-top">
              <span class="period">{{ formatWeekdayDate(weeklyTargets.thisWeek.days[0].date) }} – {{ formatWeekdayDate(weeklyTargets.thisWeek.days[5].date) }}</span>
              <span v-if="weekToDateStatus" :class="['chip', weekToDateStatus]">{{ paceLabel(weekToDateStatus) }}</span>
              <span v-else class="chip warning">No goal set</span>
            </div>
            <div class="figure">${{ Math.round(weeklyTargets.thisWeek.toDate.actualRevenue).toLocaleString() }}</div>
            <div class="caption">
              Core dine-in revenue{{ eventNightsThisWeek.length ? ' + event nights' : '' }}, week-to-date
              <template v-if="weeklyTargets.benchmarkAmount">— vs ${{ Math.round(weeklyTargets.thisWeek.toDate.targetRevenue).toLocaleString() }} expected by now this week (full week goal: ${{ Math.round(weeklyTargets.thisWeek.fullWeekTarget).toLocaleString() }})</template>
              <template v-else>— set a weekly goal below to see a target here</template>
            </div>
            <div v-if="eventNightsThisWeek.length" class="caption">★ Includes ${{ Math.round(weeklyTargets.thisWeek.toDate.eventRevenue).toLocaleString() }} of event revenue from {{ eventNightsThisWeek.map(d => formatWeekdayDate(d.date)).join(', ') }} (event night{{ eventNightsThisWeek.length === 1 ? '' : 's' }}, not scored day by day).</div>
          </div>
        </div>

        <div class="week-day-row">
          <div v-for="d in weeklyTargets.thisWeek.days" :key="d.key" :class="['day-card', !d.hasHappened && 'upcoming']">
            <div class="day-label">{{ formatWeekdayDate(d.date) }}</div>
            <div class="day-target">Target ${{ d.dollarTarget != null ? Math.round(d.dollarTarget).toLocaleString() : '—' }}<span v-if="d.coversTarget != null"> &middot; {{ d.coversTarget }} covers</span></div>
            <template v-if="d.eventNight">
              <div class="day-actual">${{ Math.round(d.eventRevenue).toLocaleString() }}<span v-if="d.actualCovers != null"> &middot; {{ d.actualCovers }} covers</span></div>
              <span class="chip event">★ Event night</span>
            </template>
            <template v-else-if="d.hasHappened">
              <div class="day-actual">${{ d.actualRevenue != null ? Math.round(d.actualRevenue).toLocaleString() : '—' }}<span v-if="d.actualCovers != null"> &middot; {{ d.actualCovers }} covers</span></div>
              <span :class="['chip', dayStatus(d) ?? 'warning']">{{ dayStatusLabel(dayStatus(d)) }}</span>
            </template>
            <template v-else>
              <div class="day-actual quiet">Not yet happened</div>
            </template>
          </div>
        </div>

        <div class="quiet-note" v-if="weeklyTargets.closureNote">{{ weeklyTargets.closureNote }} The weekly goal is unchanged; only how it's split across the days.</div>
        <div class="quiet-note" v-if="!weeklyTargets.benchmarkAmount && isOwner">Set a weekly sales goal in <NuxtLink to="/settings">Settings</NuxtLink> to see a goal for each night.</div>
        <div class="quiet-note" v-else-if="weeklyTargets.sampleOpenDays < 6">Based on only {{ weeklyTargets.sampleOpenDays }} real open day{{ weeklyTargets.sampleOpenDays === 1 ? '' : 's' }} since the location move ({{ formatWeekdayDate(weeklyTargets.sinceDate) }}) — the weekday pattern will sharpen as more data accumulates.</div>

        <div class="benchmark-form">
          <div class="section-note" v-if="weeklyTargets.benchmarkAmount">
            Weekly goal: <strong>${{ Math.round(weeklyTargets.benchmarkAmount).toLocaleString() }}</strong> of core dining sales.
            <template v-if="isOwner"><NuxtLink to="/settings">Change it in Settings</NuxtLink>, where you'll also find what the week needs to cover costs and loan payments.</template>
          </div>
          <div class="section-note" v-if="weeklyTargets.avgSpendPerCover">
            Covers targets use a real avg spend/cover of ${{ weeklyTargets.avgSpendPerCover.toFixed(2) }}, computed the same way, since {{ formatWeekdayDate(weeklyTargets.sinceDate) }}.
            <template v-if="weeklyTargets.excludedNights?.length">
              Left out as unrepresentative (spend per cover far from typical &mdash; likely an event or buyout):
              <span v-for="(n, i) in weeklyTargets.excludedNights" :key="n.date">{{ formatWeekdayDate(n.date) }} (${{ Math.round(n.spend) }}/cover){{ i < weeklyTargets.excludedNights.length - 1 ? ', ' : '.' }}</span>
            </template>
          </div>
        </div>
      </section>

      <section v-if="bookingPace?.available">
        <div class="section-label">Next 7 Nights — OpenTable bookings vs. what's usually on the book by now</div>
        <div class="week-day-row seven">
          <div v-for="n in bookingPace.nights" :key="n.date" class="day-card">
            <div class="day-label">{{ formatWeekdayDate(n.date) }}<span class="days-out"> · {{ n.daysOut === 0 ? 'tonight' : n.daysOut === 1 ? 'tomorrow' : `in ${n.daysOut} days` }}</span></div>
            <template v-if="n.special">
              <div v-if="n.booked" class="day-actual">{{ n.booked }} booked</div>
              <span :class="['chip', specialChip(n)!.cls]">{{ specialChip(n)!.label }}</span>
              <div v-if="n.special.note" class="day-target">{{ n.special.note }}</div>
            </template>
            <template v-else-if="n.booked != null">
              <div class="day-actual">{{ n.booked }} booked</div>
              <div class="day-target" v-if="n.typicalBooked != null">Usually {{ n.typicalBooked }} by now</div>
              <span v-if="paceChip(n)" :class="['chip', paceChip(n)!.cls]">{{ paceChip(n)!.label }}</span>
              <div class="day-target" v-if="n.estimate != null">Estimate <strong>{{ n.estimate }} covers</strong></div>
              <div class="day-target" v-else-if="n.weekdayAvgCovers != null">Usually {{ n.weekdayAvgCovers }} covers total</div>
            </template>
            <div v-else class="day-actual quiet">Not in the last upload</div>
          </div>
        </div>
        <div class="quiet-note">
          Bookings as of the last OpenTable upload ({{ formatSnapshot(bookingPace.snapshotDate, bookingPace.snapshotTime) }}), walk-ins excluded.
          "Usually" is the last 6 same-weekday nights at the same number of days out. Total-covers estimates (Toast, including walk-ins) are shown only
          {{ bookingPace.estimateMaxDaysOut }} days out or less — further out, the book hasn't predicted final covers better than the weekday average.
          Buyouts and closures come from Special Nights on the <NuxtLink to="/budget/revenue">Sales Plan</NuxtLink>.
        </div>
        <div v-if="bookingPace.staleDays >= bookingPace.staleAfterDays" class="drill-card">
          <span class="chip warning">⚠ Bookings {{ bookingPace.staleDays }} days old</span>
          <span class="quiet-note">Upload a fresh export on the <NuxtLink v-if="isOwner" to="/reservations">Reservations</NuxtLink><template v-else>Reservations</template> tab — pace and estimates use the book as of the last upload.</span>
        </div>
      </section>

      <!-- Last night at a glance (2026-12-07: replaces the lone Sales / Labor Hour card;
           Cost Pace and Budget Runway moved to Budget Check, which already had the month/year view). -->
      <section>
        <div class="section-label">Last Night — {{ formatWeekdayDate(data.asOfDate) }}</div>
        <div v-if="toastSynced" class="stat-row four">
          <div class="compare-card">
            <div class="date-label">Guests</div>
            <div class="amount">{{ data.toast!.covers.toLocaleString() }}</div>
          </div>
          <div class="compare-card">
            <div class="date-label">Sales</div>
            <div class="amount">${{ Math.round(lastNightRevenue).toLocaleString() }}</div>
            <div class="vs-label">All sales in QuickBooks</div>
          </div>
          <div class="compare-card">
            <div class="date-label">Labor hours</div>
            <div class="amount">{{ lastNightLaborHours!.toFixed(1) }}</div>
          </div>
          <div class="compare-card anchor">
            <div class="date-label">Sales / labor hour</div>
            <div class="amount">{{ salesPerLaborHour !== null ? `$${salesPerLaborHour.toFixed(2)}` : '—' }}</div>
          </div>
        </div>
        <div v-else class="quiet-note">No Toast data synced for {{ formatWeekdayDate(data.asOfDate) }} yet.</div>
        <div class="quiet-note">
          Month and year pace and costs as a % of sales are on
          <NuxtLink to="/budget">Budget Check</NuxtLink>.
        </div>
      </section>

      <div class="legend">
        <span class="chip good">On / ahead of target</span>
        <span class="chip warning">Watch</span>
        <span class="chip serious">Off pace</span>
        <span class="chip critical">Over / under target</span>
      </div>

      <footer>
        <span>Data source: QuickBooks Online + Toast POS, both synced nightly</span>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }
.drill-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 10px;
}
.drill-card.quiet { flex-direction: row; align-items: center; gap: 10px; padding: 12px 16px; margin-top: 10px; }
.quiet-note { font-size: 12.5px; color: var(--ink-2); }
.toast-note { margin-top: 8px; font-size: 11.5px; color: var(--ink-3); font-style: italic; }

/* ---------- hero row: month / year status ---------- */
.hero-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.hero-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hero-card.anchor { background: var(--accent-wash); border-color: transparent; }
.hero-card .hero-top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.hero-card .period { font-size: 13px; font-weight: 600; color: var(--ink-2); }
.hero-card .figure {
  font-size: 34px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  color: var(--ink);
}
.hero-card .caption { font-size: 12px; color: var(--ink-3); }

/* ---------- comparison strip ---------- */
.compare-row {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  gap: 12px;
}
.compare-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 16px 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.compare-card.anchor { background: var(--accent-wash); border-color: transparent; }
.compare-card .date-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-3);
}
.compare-card.anchor .date-label { color: var(--accent-text); }
.compare-card .amount {
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.delta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.delta.up { color: var(--good-text); }
.delta.down { color: var(--critical-text); }
.compare-card .vs-label { font-size: 12px; color: var(--ink-3); }

/* ---------- guest-economics row (sales per labor hour) ---------- */
.stat-row {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 12px;
  margin-top: 8px;
}
.stat-row.single { grid-template-columns: 1fr; }
.stat-row.four { grid-template-columns: repeat(4, 1fr); }

/* ---------- Weekly Performance: week-to-date hero + day cards ---------- */
.hero-row.single { grid-template-columns: 1fr; }
.week-day-row {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 10px;
  margin-top: 12px;
}
.day-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 14px;
  box-shadow: var(--card-shadow);
  padding: 12px 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.day-card.upcoming { opacity: 0.85; }
.chip.event { color: var(--ink); background: color-mix(in srgb, var(--accent) 22%, var(--surface-alt)); }
.day-card .day-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--ink-3);
}
.day-card .day-target { font-size: 11px; color: var(--ink-3); }
.day-card .day-actual {
  font-size: 17px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.day-card .day-actual.quiet { font-size: 12px; font-weight: 500; color: var(--ink-3); }
.week-day-row.seven { grid-template-columns: repeat(7, 1fr); }
.chip.neutral { color: var(--ink-2); background: var(--surface-alt); }
.day-card .days-out { font-weight: 500; }
.day-card .chip { align-self: flex-start; }

.benchmark-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--hair);
  margin-top: 14px;
  padding-top: 12px;
}
.benchmark-form .section-note { font-size: 12px; color: var(--ink-3); line-height: 1.5; }

@media (max-width: 760px) {
  .hero-row { grid-template-columns: 1fr; }
  .compare-row, .stat-row { grid-template-columns: 1fr 1fr; }
  .week-day-row, .week-day-row.seven { grid-template-columns: 1fr 1fr; }
}
</style>
