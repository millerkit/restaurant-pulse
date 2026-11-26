<script setup lang="ts">
// Shared page header — title, description, and the sync-status chip/"Sync
// now" button — used by every top-level page (Dashboard, P&L, Revenue
// Calendar, Budget Pace, Edit Budget). Previously each page duplicated this markup,
// and two of them (Budget Pace, Edit Budget) showed a hardcoded sample sync
// time via useSyncStatus() in useBudgetData.ts instead of the real thing.
// This component owns its own fetch of the real status (server/api/
// sync-status.get.ts) so every page gets the same real data for free,
// rather than each page needing to fold sync_runs into its own bigger API
// response just for the header.
const props = defineProps<{
  pageName: string
  description: string
  // Fallback "as of" date shown in the Sync failed / Never synced message
  // ("...showing data through <asOfLabel>") — each page formats this from
  // whatever "last real data" concept it has (Dashboard/P&L: the latest
  // daily_line_items date; Budget pages: the current as-of month/day).
  // Omit entirely on a page with no such concept; the message just drops
  // that clause.
  asOfLabel?: string
}>()

// Lets the parent page refresh its own displayed data after a manual sync
// completes — the header doesn't know what data each page shows, so it
// only reports that a sync finished, not what changed.
const emit = defineEmits<{ synced: [] }>()
// The Sous Chef can't trigger a sync (server refuses it too, shared/utils/access.ts).
const { role } = useMe()

type SyncStatus = { status: 'running' | 'success' | 'error', finishedAt: string | null } | null
const { data: syncData, refresh: refreshSyncStatus } = await useFetch<SyncStatus>('/api/sync-status')

const syncFailed = computed(() => syncData.value?.status === 'error')
const neverSynced = computed(() => !syncData.value)

// Re-evaluated periodically (not just once at page load) so "45 minutes
// ago" style displays stay accurate on a long-lived tab without needing a reload.
const now = ref(Date.now())
let nowTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => { nowTimer = setInterval(() => { now.value = Date.now() }, 30_000) })
onUnmounted(() => { if (nowTimer) clearInterval(nowTimer) })

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  const nowDate = new Date(now.value)
  const yesterday = new Date(nowDate)
  yesterday.setDate(yesterday.getDate() - 1)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === nowDate.toDateString()) return `today, ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `yesterday, ${time}`
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`
}
const lastSyncLabel = computed(() => formatSyncTime(syncData.value?.finishedAt ?? null))

// No cooldown on "Sync now": a run takes seconds, and the server refuses an
// overlapping run (409 "A sync is already running", qbo-sync-runner.ts).

const triggerState = ref<'idle' | 'syncing' | 'error'>('idle')
const triggerError = ref('')
async function syncNow() {
  if (triggerState.value === 'syncing') return
  triggerState.value = 'syncing'
  triggerError.value = ''
  try {
    await $fetch('/api/qbo/sync', { method: 'POST' })
    await refreshSyncStatus()
    triggerState.value = 'idle'
    emit('synced')
  } catch (err: any) {
    triggerState.value = 'error'
    triggerError.value = err?.data?.statusMessage || err?.message || 'Sync failed'
  }
}
</script>

<template>
  <header>
    <div>
      <h1>{{ props.pageName }}</h1>
      <div class="sub">{{ props.description }}</div>
    </div>
    <div class="as-of">
      <span :class="['chip', syncFailed ? 'critical' : neverSynced ? 'warning' : 'good']">
        {{ syncFailed ? 'Sync failed' : neverSynced ? 'Never synced' : 'Sync healthy' }}
      </span>
      <div class="sync-line">
        <template v-if="syncFailed">
          Sync failed<template v-if="props.asOfLabel"> — showing data through <strong>{{ props.asOfLabel }}</strong></template>
        </template>
        <template v-else-if="lastSyncLabel">Last synced from QuickBooks: <strong>{{ lastSyncLabel }}</strong></template>
        <template v-else-if="props.asOfLabel">Data through <strong>{{ props.asOfLabel }}</strong></template>
        <template v-else>Never synced</template>
      </div>
      <div class="sync-now-row">
        <button v-if="role === 'owner' || role === 'gm'" class="mini-btn" :disabled="triggerState === 'syncing'" title="Trigger a sync from QuickBooks/Toast now" @click="syncNow">
          {{ triggerState === 'syncing' ? 'Syncing…' : 'Sync now' }}
        </button>
        <span v-if="triggerState === 'error'" class="sync-note error">{{ triggerError }}</span>
      </div>
    </div>
  </header>
</template>

<style scoped>
/* Chip, "Last synced..." text, and the Sync now button used to each sit on
   their own stacked line — put on one row instead (at the user's request,
   while compacting the Revenue Modeling page) to save vertical space on
   every page's header, not just that one, since this component is shared.
   Wraps to a second line on a narrow viewport rather than overflowing.
   `.as-of .chip`'s global margin-bottom (main.css) is overridden below —
   scoped styles attach a data attribute to `.chip` here, giving this rule
   higher specificity than the plain global one regardless of source order. */
.as-of {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.as-of .chip { margin-bottom: 0; }
.sync-now-row {
  margin-top: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
.mini-btn {
  font-size: 11px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--hair);
  background: var(--surface);
  color: var(--accent-text);
  cursor: pointer;
}
.mini-btn:disabled { opacity: 0.5; cursor: default; }
.sync-note { font-size: 11px; color: var(--ink-3); }
.sync-note.error { color: var(--critical-text); }
</style>
