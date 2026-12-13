<script setup lang="ts">
import site from '~/config/site.json'

useHead({ title: `${site.restaurantName} — Benefits Management` })

type EmployeeRow = {
  guid: string
  name: string
  nameMissing: boolean
  eligibility: 'hours' | 'grandfathered'
  startDate: string | null
  eligibleOn: string | null
  totalHours: number
  avgPerWeek: number
  daysWorked: number
  firstShift: string | null
  lastShift: string | null
  basis: 'first90' | 'sofar' | 'trailing'
  measuredDays: number
  measuredFrom: string | null
  measuredTo: string | null
  recentAutoClockOutShifts: number
  recentAutoClockOutHours: number
}
type EligibleRow = { guid: string, name: string, eligibility: 'salaried' | 'hours' | 'grandfathered', avgPerWeek: number | null, recentAutoClockOutShifts: number }
type StaffHours =
  | { hasData: false, threshold: number, windowDays: number }
  | {
    hasData: true
    threshold: number
    windowDays: number
    windowStart: string
    windowEnd: string
    coverageDays: number
    dataGap: boolean
    eligible: EligibleRow[]
    upcoming: (EmployeeRow & { daysUntilEligible: number })[]
    waitingPeriodDays: number
    partTime: EmployeeRow[]
    excludedLogins: { name: string, totalHours: number }[]
    unmatchedSalaried: string[]
  }

const { data, pending, error, refresh } = await useFetch<StaffHours>('/api/staff-hours', { lazy: true })

// Dates are UTC-anchored ISO strings, parsed/formatted in UTC throughout —
// same convention as the other pages.
function formatDate(s: string, withYear = false) {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC'
  })
}

// One decimal, except for someone a hair under the line: 29.96 must not read
// as "30.0" while sitting in the part-time group.
function fmtHours(v: number) {
  const s = v.toFixed(1)
  return v < 30 && s === '30.0' ? v.toFixed(2) : s
}
function fmtTotal(v: number) {
  return Math.round(v).toLocaleString()
}
function fmtVsLine(v: number, threshold: number) {
  const diff = v - threshold
  const s = Math.abs(diff).toFixed(1)
  return diff >= 0 ? `+${s}` : `−${s}`
}

function autoClockOutNote(n: number) {
  return n ? `⚠ ${n} auto clock-out${n === 1 ? '' : 's'} in the last 7 days, check Toast` : ''
}
function basisLabel(r: EligibleRow) {
  if (r.eligibility === 'salaried') return 'Salaried'
  if (r.eligibility === 'grandfathered') return 'Grandfathered'
  return [`Full-time · ${fmtHours(r.avgPerWeek ?? 0)} hrs/week`, autoClockOutNote(r.recentAutoClockOutShifts)].filter(Boolean).join(' · ')
}

function basisHint(e: { basis: string, measuredDays: number, measuredFrom: string | null, measuredTo: string | null }) {
  if (e.basis === 'first90') return `Average over first 90 days, ${formatDate(e.measuredFrom ?? '')} – ${formatDate(e.measuredTo ?? '', true)}`
  return e.measuredDays >= 7
    ? `${e.measuredDays} days in, average so far since ${formatDate(e.measuredFrom ?? '')}`
    : `${e.measuredDays} day${e.measuredDays === 1 ? '' : 's'} in, no average yet`
}

function peopleLabel(n: number) {
  return `${n} ${n === 1 ? 'person' : 'people'}`
}
function averageOf(rows: EmployeeRow[]) {
  return rows.reduce((sum, r) => sum + r.avgPerWeek, 0) / (rows.length || 1)
}
// People for the plan card: everyone eligible now, then those in the waiting period.
const planEligible = computed(() => {
  const d = data.value
  if (!d || !d.hasData) return []
  return d.eligible.map(e => ({ guid: e.guid, name: e.name, basis: basisLabel(e) }))
})
const planUpcoming = computed(() => {
  const d = data.value
  if (!d || !d.hasData) return []
  return d.upcoming.map(e => ({ guid: e.guid, name: e.name, basis: `${fmtHours(e.avgPerWeek)} hrs/week so far`, eligibleOn: e.eligibleOn }))
})
const partTimeNote = computed(() => {
  const d = data.value
  if (!d || !d.hasData || !d.partTime.length) return 'no one'
  return `${peopleLabel(d.partTime.length)} · average ${averageOf(d.partTime).toFixed(1)} hrs/week`
})
</script>

<template>
  <div>
    <div v-if="pending" class="state-note">Loading staff hours…</div>
    <div v-else-if="error" class="drill-card">
      <span class="chip critical">Couldn't load staff hours</span>
      <span class="quiet-note">{{ error.message }}</span>
    </div>

    <template v-else-if="data">
      <PageHeader
        page-name="Benefits Management"
        :description="data.hasData
          ? `Average hours per week over each employee's first ${data.waitingPeriodDays} days · hours through ${formatDate(data.windowEnd, true)}`
          : `Average hours per week per employee over the last ${data.windowDays} days`"
        :as-of-label="data.hasData ? formatDate(data.windowEnd) : undefined"
        @synced="refresh()"
      />

      <section v-if="!data.hasData" class="drill-card">
        <span class="chip warning">No employee hours synced yet</span>
        <span class="quiet-note">Run <code>npm run db:backfill-toast-employee-hours</code> once to load the last {{ data.windowDays }} days; the nightly sync keeps it current after that.</span>
      </section>

      <template v-else>
        <section v-if="data.dataGap" class="drill-card">
          <span class="chip serious">Incomplete history</span>
          <span class="quiet-note">Only {{ data.coverageDays }} of the last {{ data.windowDays }} days have synced hours (from {{ formatDate(data.windowStart, true) }}). Averages below cover just those days. Re-run the backfill to fill in the rest.</span>
        </section>

        <section v-if="data.unmatchedSalaried.length" class="drill-card">
          <span class="chip serious">Salaried name not found in Toast</span>
          <span class="quiet-note">No active Toast employee matches: {{ data.unmatchedSalaried.join(', ') }}. Check the name in Settings › Benefits eligibility rules.</span>
        </section>

        <GroupPlanCard :eligible="planEligible" :upcoming="planUpcoming" />

        <details class="part-time">
          <summary>Not eligible · part-time <span class="muted">{{ partTimeNote }}</span></summary>
          <div v-if="data.partTime.length" class="pl-table-card">
            <table class="pl-table">
              <caption>Part-time employees, not eligible for health benefits</caption>
              <thead>
                <tr>
                  <th scope="col">Employee</th>
                  <th scope="col">Avg hrs/week</th>
                  <th scope="col">vs. {{ data.threshold }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="e in data.partTime" :key="e.guid">
                  <th scope="row">
                    {{ e.name }}
                    <span v-if="e.basis !== 'trailing'" class="hint">{{ basisHint(e) }}</span>
                    <span v-if="e.recentAutoClockOutShifts" class="hint">{{ autoClockOutNote(e.recentAutoClockOutShifts) }}</span>
                  </th>
                  <td class="amount">{{ fmtHours(e.avgPerWeek) }}</td>
                  <td class="vs-line">{{ fmtVsLine(e.avgPerWeek, data.threshold) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>

        <div class="method-note">
          <strong>How this is calculated.</strong>
          Eligible = averaging {{ data.threshold }}+ Toast hours a week over the first {{ data.waitingPeriodDays }} days from a person's first shift (the trailing {{ data.windowDays }} days if we didn't see them start); salaried and grandfathered staff always are.
          <template v-if="data.excludedLogins.length">
            Not listed, because {{ data.excludedLogins.length === 1 ? "it's a shared station login rather than a person" : "they're shared station logins rather than people" }}:
            {{ data.excludedLogins.map(l => `${l.name} (${fmtTotal(l.totalHours)} hrs)`).join(', ') }}.
          </template>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }

.pl-table-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 4px 4px;
  overflow-x: auto;
}
.part-time summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--ink-2); padding: 4px 6px; }
.part-time summary .muted { font-weight: 500; color: var(--ink-3); margin-left: 6px; }
.part-time .pl-table-card { margin-top: 8px; }
table.pl-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  min-width: 560px;
}
.pl-table caption { display: none; }
.pl-table th, .pl-table td {
  padding: 12px 16px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pl-table th:first-child, .pl-table td:first-child {
  text-align: left;
  white-space: normal;
}
.pl-table thead th {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--ink-3);
  border-bottom: 1px solid var(--hair);
}
.pl-table tbody th {
  font-weight: 600;
  font-size: 13px;
  color: var(--ink);
}
.pl-table tbody tr { border-bottom: 1px solid var(--hair); }
.pl-table tbody tr:last-child { border-bottom: none; }
.pl-table .amount { font-weight: 700; color: var(--ink); }
.pl-table .vs-line { color: var(--ink-2); }
.pl-table .hint {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-3);
}

.drill-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
.quiet-note { font-size: 12.5px; color: var(--ink-2); }

.method-note {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-3);
  padding: 0 6px;
}
.method-note strong { color: var(--ink-2); }
</style>
