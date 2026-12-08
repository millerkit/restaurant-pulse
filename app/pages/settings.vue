<script setup lang="ts">
import site from '~/config/site.json'

useHead({ title: `${site.restaurantName} — Settings` })

// Settings hub (2026-11 UI cleanup, phase 1). Holds the technical pieces
// that don't belong in anyone's day-to-day nav: data connections and the
// reservation upload, database update status, then targets/alert levels and
// the restaurant's room setup (moved here 2026-11-08). People & Access
// arrives with roles in phase 2.

type QboStatus =
  | { connected: true, environment: string, realmId: string, companyName?: string }
  | { connected: false, reason: 'not_connected' | 'reconnect_required' }

const { data: qbo, pending: qboPending, error: qboError } = await useFetch<QboStatus>('/api/qbo/status', { server: false })

type MigrationStatus =
  | { available: false }
  | { available: true, total: number, pending: string[], lastAppliedAt: string | null }
const { data: migrations } = await useFetch<MigrationStatus>('/api/settings/migrations')
const migrationsPending = computed(() => (migrations.value?.available ? migrations.value.pending : []))
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// OpenTable upload freshness. The booking shading on Summary's night cards is only as current as the
// newest upload that reaches tonight or later, so that one's age is what's judged (2026-12-08: an
// export of past dates only had read "Up to date" while the book ahead was days old). Same 2 days
// as STALE_AFTER_DAYS in server/utils/booking-pace.ts.
const RESERVATIONS_STALE_AFTER_DAYS = 2
type ReservationsStatus =
  | { hasData: false }
  | { hasData: true, rows: number, dateFrom: string, dateTo: string, imports: { importedAt: string, dateFrom: string, dateTo: string }[], newestHasUpcoming: boolean, upcomingUploadedAt: string | null }
const { data: reservations, pending: reservationsPending } = await useFetch<ReservationsStatus>('/api/reservations', { server: false })
const reservationsLastUpload = computed(() => (reservations.value?.hasData ? reservations.value.imports[0]?.importedAt ?? null : null))
const daysAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
const reservationsAgeDays = computed(() => (reservationsLastUpload.value ? daysAgo(reservationsLastUpload.value) : null))
const reservationsLatestRange = computed(() => (reservations.value?.hasData ? reservations.value.imports[0] ?? null : null))
// The newest upload had only past dates: the book ahead comes from an older one (or none).
const reservationsNoUpcoming = computed(() => !!reservations.value?.hasData && !reservations.value.newestHasUpcoming)
const reservationsUpcomingAgeDays = computed(() => {
  if (!reservations.value?.hasData) return null
  const at = reservations.value.upcomingUploadedAt
  return at ? daysAgo(at) : null
})
const reservationsStale = computed(() => {
  if (!reservations.value?.hasData) return false
  if (reservations.value.upcomingUploadedAt == null) return true
  return (reservationsUpcomingAgeDays.value ?? 0) >= RESERVATIONS_STALE_AFTER_DAYS
})
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

</script>

<template>
  <div>
    <PageHeader
      page-name="Settings"
      description="Connections, targets, and the restaurant setup behind the rest of the app."
    />

    <section class="settings-section">
      <h2 class="settings-h">Connections &amp; Data</h2>
      <div class="settings-grid">
        <div class="settings-card">
          <div class="settings-card-top">
            <span class="settings-card-title">QuickBooks</span>
            <span v-if="qboPending" class="chip neutral">Checking…</span>
            <span v-else-if="qboError" class="chip warning">Couldn't check</span>
            <span v-else-if="qbo?.connected" class="chip good">✓ Connected</span>
            <span v-else class="chip critical">✕ {{ qbo?.reason === 'reconnect_required' ? 'Needs reconnecting' : 'Not connected' }}</span>
          </div>
          <p class="settings-card-body">
            <template v-if="qbo?.connected">
              Profit &amp; loss figures sync nightly from <strong>{{ qbo.companyName || 'QuickBooks' }}</strong>
              <span v-if="qbo.environment !== 'production'"> ({{ qbo.environment }})</span>.
            </template>
            <template v-else>Sales and cost figures come from QuickBooks. Connect it to keep them current.</template>
          </p>
          <a v-if="!qboPending && !qbo?.connected" class="settings-btn" href="/api/qbo/connect">Connect QuickBooks</a>
        </div>

        <div class="settings-card">
          <div class="settings-card-top">
            <span class="settings-card-title">Toast</span>
          </div>
          <p class="settings-card-body">Guest counts, hours worked and per-area sales sync nightly alongside QuickBooks. Use “Sync now” above to pull the latest.</p>
        </div>

        <div class="settings-card">
          <div class="settings-card-top">
            <span class="settings-card-title">OpenTable reservations</span>
            <span v-if="reservationsPending" class="chip neutral">Checking…</span>
            <span v-else-if="!reservations?.hasData" class="chip warning">▲ No data</span>
            <span v-else-if="reservationsNoUpcoming && reservationsStale" class="chip warning">▲ No nights ahead</span>
            <span v-else-if="reservationsStale" class="chip warning">▲ Upload due</span>
            <span v-else class="chip good">✓ Up to date</span>
          </div>
          <p v-if="reservations?.hasData && reservationsLastUpload" class="settings-card-body">
            Last uploaded {{ fmtDateTime(reservationsLastUpload) }}<template v-if="reservationsAgeDays">
              ({{ reservationsAgeDays }} days ago)</template><template v-if="reservationsLatestRange">, with visits {{ fmtDay(reservationsLatestRange.dateFrom) }} – {{ fmtDay(reservationsLatestRange.dateTo) }}</template>.
            <template v-if="reservationsNoUpcoming"> That export had only past dates, so the book ahead
              <template v-if="reservations.upcomingUploadedAt">is from {{ fmtDateTime(reservations.upcomingUploadedAt) }}</template><template v-else>is missing</template>.
              Export again with dates from today out a few weeks.</template>
            <template v-else-if="reservationsStale"> Summary's nights ahead show no bookings until you upload a fresh export.</template>
            All uploads together hold {{ reservations.rows.toLocaleString() }} reservations, {{ fmtDay(reservations.dateFrom) }} – {{ fmtDay(reservations.dateTo) }}.
          </p>
          <p v-else class="settings-card-body">Upload an OpenTable export (dates from today out a few weeks) so Summary's nights ahead show bookings. Every couple of days.</p>
          <NuxtLink class="settings-btn" to="/reservations">Upload reservations</NuxtLink>
        </div>

        <div v-if="migrations?.available" class="settings-card">
          <div class="settings-card-top">
            <span class="settings-card-title">Database updates</span>
            <span v-if="migrationsPending.length" class="chip critical">✕ {{ migrationsPending.length }} not applied</span>
            <span v-else class="chip good">✓ Up to date</span>
          </div>
          <p class="settings-card-body">
            <template v-if="migrationsPending.length">
              These didn't apply when the app last started, so some pages may show errors:
              <strong>{{ migrationsPending.join(', ') }}</strong>. The server log has the reason (search for “[migrate] FAILED”).
            </template>
            <template v-else>
              Applied automatically each time a new version starts.
              <template v-if="migrations.lastAppliedAt"> Last change {{ fmtDateTime(migrations.lastAppliedAt) }}.</template>
            </template>
          </p>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <h2 class="settings-h">Targets &amp; Alert Levels</h2>
      <TargetsSettings />
    </section>

    <section class="settings-section">
      <h2 class="settings-h">People &amp; Access</h2>
      <PeopleAccessSettings />
    </section>

    <section class="settings-section">
      <h2 class="settings-h">Staff &amp; Pay Rules</h2>
      <StaffRulesSettings />
    </section>

    <section class="settings-section">
      <h2 class="settings-h">Restaurant Setup</h2>
      <RestaurantSetupSettings />
    </section>
  </div>
</template>

<style scoped>
.settings-section { margin-top: 22px; }
.settings-h {
  font-size: 13px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-3);
  margin: 0 0 10px;
}
.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
}
.settings-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 12px;
  box-shadow: var(--card-shadow);
}
.settings-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.settings-card-top .chip { margin: 0; }
.chip.neutral { color: var(--ink-3); background: var(--surface-alt); }
.settings-card-title { font-size: 15px; font-weight: 800; color: var(--ink); }
.settings-card-body { margin: 0; font-size: 13px; line-height: 1.45; color: var(--ink-2); flex: 1; }
.settings-btn {
  align-self: flex-start;
  font-size: 12.5px;
  font-weight: 700;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--hair);
  background: var(--surface-alt);
  color: var(--accent-text);
  text-decoration: none;
}
.settings-btn:hover { background: var(--accent-wash); }
</style>
