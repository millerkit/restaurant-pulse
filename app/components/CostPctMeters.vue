<script setup lang="ts">
// Food & drink cost, labor and prime cost as a % of sales, month to date, against the
// targets in Settings › Targets & Alert Levels. Moved from This Week to Budget Check
// (2026-12-07) when This Week became the night-by-night Nights page.
// Uses /api/dashboard's month actuals; owner pay is left out of labor and prime cost
// (a hired-staff target never assumed the owners draw a salary) and shown in a note.
import { benchmarkStatus } from '~/composables/useBudgetData'

// `year` is the year Budget Check is showing: a finished one reads December.
const props = defineProps<{ year: number }>()
const { data, pending } = await useFetch('/api/dashboard', { query: { year: props.year }, lazy: true })

const METERS = [
  { key: 'cogs', label: 'Food & Drink Cost', benchmarkKey: 'cogs', scaleMax: 40 },
  { key: 'labor', label: 'Labor', benchmarkKey: 'labor', scaleMax: 40 },
  { key: 'prime', label: 'Prime Cost', hint: 'food & drink + labor', benchmarkKey: 'prime_cost', scaleMax: 80 }
] as const

const meters = computed(() => {
  const d = data.value as any
  const revenue = d?.month?.actuals?.revenue
  if (!revenue) return []
  const byCategory = Object.fromEntries((d.benchmarks ?? []).map((b: any) => [b.category, b]))
  const { cogs } = d.month.actuals
  const labor = d.month.actuals.labor - (d.month.ownerCompLabor ?? 0)
  const pctByKey: Record<string, number> = {
    cogs: (cogs / revenue) * 100,
    labor: (labor / revenue) * 100,
    prime: ((cogs + labor) / revenue) * 100
  }
  return METERS.map((m) => {
    const pct = pctByKey[m.key]!
    const benchmark = byCategory[m.benchmarkKey]
    const status = benchmark ? benchmarkStatus(pct / 100, benchmark) : null
    return { ...m, pct, benchmark, status }
  })
})

const ownerPayNote = computed(() => {
  const d = data.value as any
  const revenue = d?.month?.actuals?.revenue
  const ownerComp = d?.month?.ownerCompLabor
  if (!revenue || !ownerComp) return null
  return { ownerComp, pct: (d.month.actuals.labor / revenue) * 100, names: d.month.ownerCompAccountNames as string[] }
})

// The dashboard's month is the last synced night's month, which on the 1st can still be last month.
const throughLabel = computed(() => {
  const date = (data.value as any)?.asOfDate as string | undefined
  if (!date) return null
  const d = new Date(`${date}T00:00:00Z`)
  const month = d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })
  return `${month} 1–${d.getUTCDate()}`
})

// Icon + label on every chip, never color alone.
function statusLabel(status: string | null) {
  if (status === 'good') return '✓ On target'
  if (status === 'warning') return '▲ Watch'
  if (status === 'serious') return '▲ Off target'
  if (status === 'critical') return '⚠ Over target'
  return 'No target set'
}
</script>

<template>
  <div v-if="meters.length" class="cost-pct">
    <div class="meter-row">
      <div v-for="m in meters" :key="m.key" :class="['meter-card', m.key === 'prime' && 'anchor']">
        <div class="meter-head">
          <span class="name">{{ m.label }}<span v-if="'hint' in m" class="hint"> {{ m.hint }}</span></span>
          <span class="value" :style="{ color: `var(--${m.status ?? 'ink-3'})` }">{{ m.pct.toFixed(1) }}%</span>
        </div>
        <div class="meter-track">
          <div class="meter-marker" :style="{ left: Math.min(100, (m.pct / m.scaleMax) * 100) + '%', background: `var(--${m.status ?? 'ink-3'})` }"></div>
        </div>
        <div class="meter-scale"><span>0%</span><span>{{ m.scaleMax / 2 }}%</span><span>{{ m.scaleMax }}%</span></div>
        <div class="meter-foot">
          <span v-if="m.benchmark">Target: &le;{{ (m.benchmark.targetPct * 100).toFixed(0) }}% of sales</span>
          <span v-else>No target set</span>
          <span :class="['chip', m.status ?? 'warning']">{{ statusLabel(m.status) }}</span>
        </div>
      </div>
    </div>
    <div v-if="throughLabel" class="section-note">{{ throughLabel }}, from QuickBooks as of the last sync.</div>
    <div v-if="ownerPayNote" class="section-note">
      Labor leaves out ${{ Math.round(ownerPayNote.ownerComp).toLocaleString() }} of owner pay ({{ ownerPayNote.names.join(', ') }}).
      Including it: {{ ownerPayNote.pct.toFixed(1) }}% of sales.
    </div>
  </div>
  <div v-else-if="!pending" class="section-note">No sales synced from QuickBooks for {{ year }} yet.</div>
</template>

<style scoped>
.cost-pct { display: flex; flex-direction: column; gap: 10px; }
.meter-row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; }
.meter-card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  box-shadow: var(--card-shadow); padding: 16px 18px 18px;
}
.meter-card.anchor { background: var(--accent-wash); border-color: transparent; }
.meter-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.meter-head .name { font-size: 14px; font-weight: 700; }
.meter-head .name .hint { display: block; font-size: 11px; font-weight: 500; color: var(--ink-3); }
.meter-head .value { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.meter-track { position: relative; height: 10px; border-radius: 6px; background: var(--surface-alt); margin: 6px 0 8px; }
.meter-marker { position: absolute; top: -3px; width: 3px; height: 16px; border-radius: 2px; background: var(--ink); }
.meter-scale { display: flex; justify-content: space-between; font-size: 10px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.meter-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; font-size: 12px; color: var(--ink-2); }
@media (max-width: 760px) {
  .meter-row { grid-template-columns: 1fr; }
}
</style>
