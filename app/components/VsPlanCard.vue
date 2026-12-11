<script setup lang="ts">
// One measure (guests a night, or spend per guest) vs. plan on Covers & Spend (2026-12-10, Kit):
// the headline figure with its own label (e.g. "Whole restaurant"), then a small Area / Actual /
// Plan / vs. plan table for the areas.
import { fmtPlanValue, vsPlan, type PlanKind } from '~/utils/vsPlan'

export type VsPlanRow = { key: string, label: string, note?: string, actual: number | null, planned: number | null }

defineProps<{ title: string, kind: PlanKind, headline: VsPlanRow | null, rows: VsPlanRow[], live?: boolean }>()
</script>

<template>
  <div class="vp-card" :class="{ live }">
    <div class="vp-title">{{ title }}</div>
    <div v-if="headline" class="vp-headline">
      <div class="vp-headline-label">{{ headline.label }}<span v-if="headline.note" class="vp-note"> · {{ headline.note }}</span></div>
      <div class="vp-headline-row">
        <span class="vp-figure">{{ fmtPlanValue(headline.actual, kind) }}</span>
        <span v-if="vsPlan(headline.actual, headline.planned, kind)" :class="['chip', vsPlan(headline.actual, headline.planned, kind)!.status]">{{ vsPlan(headline.actual, headline.planned, kind)!.text }}</span>
      </div>
      <div class="vp-plan">Plan {{ fmtPlanValue(headline.planned, kind) }}</div>
    </div>
    <table v-if="rows.length" class="vp-table">
      <caption>{{ title }} by area: actual, plan and the difference</caption>
      <thead>
        <tr><th scope="col">Area</th><th scope="col">Actual</th><th scope="col">Plan</th><th scope="col">vs. plan</th></tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.key">
          <th scope="row">{{ r.label }}<span v-if="r.note" class="vp-note"> · {{ r.note }}</span></th>
          <td class="vp-num">{{ fmtPlanValue(r.actual, kind) }}</td>
          <td class="vp-num vp-muted">{{ fmtPlanValue(r.planned, kind) }}</td>
          <td><span v-if="vsPlan(r.actual, r.planned, kind, true)" :class="['chip', vsPlan(r.actual, r.planned, kind, true)!.status]">{{ vsPlan(r.actual, r.planned, kind, true)!.text }}</span></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.vp-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 16px 18px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.vp-card.live { background: var(--accent-wash); border-color: transparent; }
.vp-title { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ink-3); }
.vp-headline { display: flex; flex-direction: column; gap: 2px; }
.vp-headline-label { font-size: 13px; font-weight: 700; color: var(--ink); }
.vp-headline-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.vp-figure { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; color: var(--ink); }
.vp-plan { font-size: 12px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.vp-note { font-weight: 500; color: var(--ink-3); }
.vp-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; border-top: 1px dashed var(--hair); }
.vp-table caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.vp-table th, .vp-table td { padding: 8px 8px; text-align: left; white-space: nowrap; }
.vp-table th:first-child { padding-left: 0; }
.vp-table thead th { font-size: 10.5px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; color: var(--ink-3); padding-top: 10px; }
.vp-table tbody th { font-weight: 600; color: var(--ink); white-space: normal; }
.vp-table tbody tr { border-top: 1px solid var(--hair); }
.vp-table td.vp-num { font-weight: 700; color: var(--ink); text-align: right; width: 64px; }
.vp-table thead th:nth-child(2), .vp-table thead th:nth-child(3) { text-align: right; }
.vp-table td.vp-muted { font-weight: 500; color: var(--ink-3); }
.vp-table td:last-child { padding-left: 14px; }
@media (max-width: 600px) {
  .vp-table th, .vp-table td { padding: 7px 4px; }
  .vp-table td.vp-num { width: auto; }
  .vp-table td:last-child { padding-left: 6px; }
}
</style>
