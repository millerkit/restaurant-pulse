<script setup lang="ts">
import site from '~/config/site.json'

useHead({ title: `${site.restaurantName} — Forecast Accuracy` })

type Err = { forecast: number, deviationPct: number | null }
type Row = { bucket: string, label: string, snapshotDate: string, kind: string, source: string, leadWeeks: number, forecasts: Record<string, Err> }
type Month = { year: number, month: number, actuals: Record<string, number | null>, rows: Row[] }
type Summary = { bucket: string, label: string, mape: Record<string, { meanAbsPct: number, n: number } | null> }
type Accuracy = { months: Month[], summary: Summary[], snapshotCount: number, firstSnapshot: string | null, lastSnapshot: string | null }

const { data, pending, error, refresh } = await useFetch<Accuracy>('/api/forecast/accuracy', { lazy: true })

// Forecasts left to right in the order they were made (earliest first), then the actual on the right.
const COLUMNS = [
  { key: 'w8', label: '8 weeks out' },
  { key: 'w4', label: '4 weeks out' },
  { key: 'w1', label: '1 week out' },
  { key: 'month_start', label: 'Month-start plan' }
]
const METRICS: { key: string, label: string, kind: 'money' | 'count', live?: boolean }[] = [
  { key: 'sales', label: 'Total sales', kind: 'money' },
  { key: 'core_sales', label: 'Dine-in sales', kind: 'money', live: true },
  { key: 'covers', label: 'Covers', kind: 'count' },
  { key: 'food_drink_cost', label: 'Food & drink cost', kind: 'money' },
  { key: 'labor', label: 'Labor', kind: 'money' },
  { key: 'opex', label: 'Operating expenses', kind: 'money' },
  { key: 'other_income', label: 'Other income', kind: 'money' },
  { key: 'other_expense', label: 'Other expense', kind: 'money' },
  { key: 'net_income', label: 'Net income', kind: 'money' }
]
const SUMMARY_METRICS = [
  { key: 'sales', label: 'Total sales' },
  { key: 'core_sales', label: 'Dine-in sales' },
  { key: 'covers', label: 'Covers' },
  { key: 'net_income', label: 'Net income' }
]

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const fmtMoney = (v: number) => `${v < 0 ? '−' : ''}$${Math.abs(Math.round(v)).toLocaleString()}`
const fmt = (kind: 'money' | 'count', v: number | null | undefined) => v == null ? '—' : kind === 'money' ? fmtMoney(v) : Math.round(v).toLocaleString()
const fmtDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

// How far the actual landed from the forecast: (actual − forecast) ÷ |forecast|, + = actual came in higher.
// Status is always icon + words, never color alone; the color grades the size of the miss, not good/bad.
function pctText(pct: number) { return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%` }
function devChip(e: number | null | undefined, forecast: number, actual: number | null | undefined) {
  if (e == null) {
    // A forecast of 0 has no percentage; say so when something did land.
    return forecast === 0 && actual != null && actual !== 0 ? { cls: 'critical', text: '⚠ not planned' } : null
  }
  const pct = Math.abs(e) * 100
  const text = `${e > 0 ? '+' : e < 0 ? '−' : ''}${pctText(pct)}`
  if (pct <= 5) return { cls: 'good', text: `✓ ${text}` }
  if (pct <= 15) return { cls: 'warning', text: `${e > 0 ? '▲' : '▼'} ${text}` }
  return { cls: 'critical', text: `⚠ ${text}` }
}
// Average size of miss: no direction, so no sign or arrow.
function missChip(v: number) {
  const pct = Math.abs(v) * 100
  if (pct <= 5) return { cls: 'good', text: `✓ ${pctText(pct)}` }
  if (pct <= 15) return { cls: 'warning', text: pctText(pct) }
  return { cls: 'critical', text: `⚠ ${pctText(pct)}` }
}
function cellChip(m: Month, bucket: string, metric: string) {
  const c = cell(m, bucket, metric)
  return c ? devChip(c.deviationPct, c.forecast, m.actuals[metric]) : null
}

function cell(m: Month, bucket: string, metric: string) {
  const r = m.rows.find(x => x.bucket === bucket)
  return r?.forecasts[metric] ?? null
}
function columnNote(m: Month, bucket: string) {
  const r = m.rows.find(x => x.bucket === bucket)
  if (!r) return ''
  return bucket === 'month_start' ? fmtDate(r.snapshotDate) : `${r.leadWeeks} wk${r.leadWeeks === 1 ? '' : 's'} out (${fmtDate(r.snapshotDate)})`
}
</script>

<template>
  <div>
    <div v-if="pending" class="state-note">Loading forecast accuracy…</div>
    <div v-else-if="error" class="drill-card">
      <span class="chip critical">Couldn't load forecast accuracy</span>
      <span class="quiet-note">{{ error.message }}</span>
    </div>

    <template v-else-if="data">
      <PageHeader
        page-name="Forecast Accuracy"
        description="How far the saved forecasts were from what actually happened, by how far ahead they were made"
        @synced="refresh()"
      />

      <section class="drill-card">
        <span class="chip warning">Fills in over time</span>
        <span class="quiet-note">
          The forecast rewrites itself every night, so the app saves a copy every Monday and on the 1st of each month.
          A month shows up here once it has closed and finished syncing. Nothing can be filled in for the past, so this page gets more useful as months close.
          <template v-if="data.snapshotCount > 0">
            {{ data.snapshotCount }} snapshot{{ data.snapshotCount === 1 ? '' : 's' }} saved so far, {{ fmtDate(data.firstSnapshot!) }} – {{ fmtDate(data.lastSnapshot!) }}.
          </template>
          <template v-else>No snapshots saved yet; the first is taken after the next nightly sync.</template>
          Each forecast is followed by how far the actual landed from it, as a % of the forecast:
          ▲ / + means the actual came in higher than forecast, ▼ / − means lower.
        </span>
      </section>

      <section v-if="data.summary.length">
        <div class="section-head">
          <div class="section-label">Average miss by how far ahead</div>
          <div class="section-note">Average size of the miss (ignoring direction, as a % of the forecast) across every closed month and snapshot in that group.</div>
        </div>
        <div class="pl-table-card">
          <table class="pl-table">
            <caption>Mean absolute percent error by lead time</caption>
            <thead>
              <tr>
                <th scope="col">Forecast made</th>
                <th v-for="m in SUMMARY_METRICS" :key="m.key" scope="col">{{ m.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in data.summary" :key="s.bucket">
                <th scope="row">{{ s.label }}</th>
                <td v-for="m in SUMMARY_METRICS" :key="m.key" class="amount">
                  <template v-if="s.mape[m.key]">
                    <span :class="['chip', missChip(s.mape[m.key]!.meanAbsPct).cls]">{{ missChip(s.mape[m.key]!.meanAbsPct).text }}</span>
                    <span class="hint">{{ s.mape[m.key]!.n }} forecast{{ s.mape[m.key]!.n === 1 ? '' : 's' }}</span>
                  </template>
                  <template v-else>—</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="data.months.length === 0" class="drill-card">
        <span class="chip warning">No closed months with snapshots yet</span>
        <span class="quiet-note">The first month to appear is the first one that was snapshotted and then closed and synced.</span>
      </section>

      <section v-for="m in [...data.months].reverse()" :key="`${m.year}-${m.month}`">
        <div class="section-head">
          <div class="section-label">{{ MONTH_NAMES[m.month - 1] }} {{ m.year }}</div>
        </div>
        <div class="pl-table-card">
          <table class="pl-table">
            <caption>{{ MONTH_NAMES[m.month - 1] }} {{ m.year }}: forecasts, then actual</caption>
            <thead>
              <tr>
                <th scope="col">&nbsp;</th>
                <th v-for="c in COLUMNS" :key="c.key" scope="col">
                  {{ c.label }}
                  <span v-if="columnNote(m, c.key)" class="hint">{{ columnNote(m, c.key) }}</span>
                </th>
                <th scope="col">Live, during month</th>
                <th scope="col" class="actual-col">Actual</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="metric in METRICS" :key="metric.key">
                <th scope="row">{{ metric.label }}</th>
                <td v-for="c in COLUMNS" :key="c.key" class="amount">
                  <template v-if="cell(m, c.key, metric.key)">
                    {{ fmt(metric.kind, cell(m, c.key, metric.key)!.forecast) }}
                    <span v-if="cellChip(m, c.key, metric.key)" :class="['chip', cellChip(m, c.key, metric.key)!.cls]">{{ cellChip(m, c.key, metric.key)!.text }}</span>
                  </template>
                  <template v-else>—</template>
                </td>
                <td class="amount">
                  <template v-if="metric.live && cell(m, 'live', metric.key)">
                    {{ fmt(metric.kind, cell(m, 'live', metric.key)!.forecast) }}
                    <span v-if="cellChip(m, 'live', metric.key)" :class="['chip', cellChip(m, 'live', metric.key)!.cls]">{{ cellChip(m, 'live', metric.key)!.text }}</span>
                  </template>
                  <template v-else>—</template>
                </td>
                <td class="amount actual-col">{{ fmt(metric.kind, m.actuals[metric.key]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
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
.pl-table .chip { margin-left: 6px; }
.actual-col { font-weight: 600; border-left: 1px solid var(--hair); }
.hint { display: block; font-size: 11px; font-weight: 400; color: var(--ink-3); }
</style>
