<script setup lang="ts">
import site from '~/config/site.json'
import {
  MONTH_ABBR, MONTH_FULL, formatSeasonValue, seasonHeadline, seasonTint,
  type SeasonMetric, type SeasonPoint
} from '~/utils/seasonalTrends'

useHead({ title: `${site.restaurantName} — Seasonal Trends` })

// One headline, one small sales chart and one shaded table (simplified 2026-12-07 from three
// full-size bar charts). Each figure is a month as a % of a typical month at the same location;
// see server/utils/capacity-history.ts (`buildSeries`) for how "typical" is measured.
const { data: historyData, pending, error, refresh } = await useFetch<{
  asOfYear: number | null
  historicalYears: number[]
  currentYear: number | null
  coversSeries: SeasonPoint[]
  spendSeries: SeasonPoint[]
  revenueSeries: SeasonPoint[]
}>('/api/capacity/history', { lazy: true })

const METRICS: { key: SeasonMetric, label: string }[] = [
  { key: 'revenue', label: 'Sales per night' },
  { key: 'covers', label: 'Guests per night' },
  { key: 'spend', label: 'Spend per guest' }
]
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

const seriesFor = (m: SeasonMetric): SeasonPoint[] => {
  const d = historyData.value
  if (!d) return []
  return m === 'revenue' ? d.revenueSeries : m === 'covers' ? d.coversSeries : d.spendSeries
}
const hasData = computed(() => METRICS.some(m => seriesFor(m.key).length > 0))

// Most recent year first in the table.
const years = computed(() => {
  const d = historyData.value
  if (!d) return [] as number[]
  const ys = [...d.historicalYears]
  if (d.currentYear != null && !ys.includes(d.currentYear)) ys.push(d.currentYear)
  return ys.sort((a, b) => b - a)
})
const priorYear = computed(() => years.value.find(y => y !== historyData.value?.currentYear) ?? null)

const lookup = computed(() => {
  const map = new Map<string, SeasonPoint>()
  for (const m of METRICS) for (const p of seriesFor(m.key)) map.set(`${m.key}:${p.year}:${p.month}`, p)
  return map
})
const point = (m: SeasonMetric, year: number | null, month: number) =>
  year == null ? undefined : lookup.value.get(`${m}:${year}:${month}`)

const headline = computed(() => seasonHeadline(seriesFor('revenue'), seriesFor('covers'), seriesFor('spend')))

// The first Cambridge St month this year gets a dashed line on its left (the move).
const moveMonth = computed(() => {
  const y = historyData.value?.currentYear
  return seriesFor('revenue').find(p => p.year === y && p.location === 'cambridgeSt')?.month
    ?? seriesFor('covers').find(p => p.year === y && p.location === 'cambridgeSt')?.month
    ?? null
})

// ---- Sales chart (bars start at zero) ------------------------------------
const CHART_PX = 110
const chartMax = computed(() => {
  const max = Math.max(0, ...seriesFor('revenue').map(p => p.indexPct))
  return Math.max(120, Math.ceil((max + 5) / 10) * 10)
})
const barPx = (pct: number) => `${Math.round((pct / chartMax.value) * CHART_PX)}px`
const refLinePx = computed(() => `${Math.round((100 / chartMax.value) * CHART_PX)}px`)

// ---- Detail line (hover or tap a month) ----------------------------------
const focus = ref<{ metric: SeasonMetric, month: number } | null>(null)
const detail = computed(() => {
  const f = focus.value
  if (!f) return null
  const label = METRICS.find(m => m.key === f.metric)!.label
  const parts = years.value.map((y) => {
    const p = point(f.metric, y, f.month)
    if (!p) return null
    return `${y}: ${formatSeasonValue(f.metric, p.value)}, ${Math.round(p.indexPct)}% of typical${p.inProgress ? ' (so far)' : ''}`
  }).filter(Boolean)
  return { title: `${MONTH_FULL[f.month - 1]}, ${label.toLowerCase()}`, parts }
})
</script>

<template>
  <div>
    <div v-if="pending" class="state-note">Loading historical data…</div>
    <div v-else-if="error" class="drill-card">
      <span class="chip critical">Couldn't load historical data</span>
      <span class="quiet-note">{{ error.message }}</span>
    </div>

    <template v-else>
      <PageHeader
        page-name="Seasonal Trends"
        description="Which months are busy and which are slow, this year and last."
        @synced="refresh()"
      />

      <section v-if="historyData && hasData" class="season-card">
        <div v-if="headline.length" class="headline">
          <p class="lead">{{ headline[0] }}</p>
          <p v-if="headline[1]" class="sub">{{ headline[1] }}</p>
        </div>

        <div class="legend">
          <span><span class="swatch bar-cur"></span>{{ historyData.currentYear }}</span>
          <span v-if="priorYear"><span class="swatch bar-prior"></span>{{ priorYear }}</span>
          <span><span class="swatch up"></span>Above a typical month ▲</span>
          <span><span class="swatch down"></span>Below ▼</span>
        </div>

        <div class="table-scroll" @mouseleave="focus = null">
          <table class="season-table">
            <colgroup><col class="label-col"><col class="year-col"><col v-for="m in MONTHS" :key="m"></colgroup>
            <thead>
              <tr class="chart-row" aria-hidden="true">
                <th class="row-label chart-label" scope="row" colspan="2">
                  Sales per night
                  <span class="ref-tick" :style="{ bottom: refLinePx }">100</span>
                </th>
                <td
                  v-for="m in MONTHS" :key="m"
                  class="chart-cell" :class="{ focused: focus?.month === m && focus.metric === 'revenue' }"
                  @mouseenter="focus = { metric: 'revenue', month: m }"
                  @click="focus = { metric: 'revenue', month: m }"
                >
                  <div class="bars" :style="{ height: `${CHART_PX}px` }">
                    <span class="ref-line" :style="{ bottom: refLinePx }"></span>
                    <span
                      v-if="point('revenue', priorYear, m)"
                      class="bar bar-prior" :style="{ height: barPx(point('revenue', priorYear, m)!.indexPct) }"
                    ></span>
                    <span
                      v-if="point('revenue', historyData.currentYear, m)"
                      class="bar bar-cur" :class="{ 'so-far': point('revenue', historyData.currentYear, m)!.inProgress }"
                      :style="{ height: barPx(point('revenue', historyData.currentYear, m)!.indexPct) }"
                    ></span>
                  </div>
                </td>
              </tr>
              <tr class="month-row">
                <th scope="col"><span class="sr-only">Measure</span></th>
                <th scope="col"><span class="sr-only">Year</span></th>
                <th v-for="m in MONTHS" :key="m" scope="col">{{ MONTH_ABBR[m - 1] }}</th>
              </tr>
            </thead>
            <tbody v-for="metric in METRICS" :key="metric.key" class="metric-group">
              <tr v-for="(y, yi) in years" :key="y">
                <th v-if="yi === 0" scope="rowgroup" class="row-label" :rowspan="years.length">{{ metric.label }}</th>
                <th scope="row" class="year">{{ y }}</th>
                <td
                  v-for="m in MONTHS" :key="m"
                  :class="{ move: y === historyData.currentYear && m === moveMonth, focused: focus?.month === m && focus.metric === metric.key }"
                  @mouseenter="focus = { metric: metric.key, month: m }"
                  @click="focus = { metric: metric.key, month: m }"
                >
                  <template v-if="point(metric.key, y, m)">
                    <span
                      class="cell"
                      :class="[
                        seasonTint(point(metric.key, y, m)!.indexPct).side,
                        { strong: seasonTint(point(metric.key, y, m)!.indexPct).strong, 'so-far': point(metric.key, y, m)!.inProgress }
                      ]"
                    >{{ Math.round(point(metric.key, y, m)!.indexPct) }}<span v-if="seasonTint(point(metric.key, y, m)!.indexPct).side" class="mark">{{ seasonTint(point(metric.key, y, m)!.indexPct).side === 'up' ? '▲' : '▼' }}</span></span>
                  </template>
                  <span v-else class="empty">–</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="detail" aria-live="polite">
          <template v-if="detail">
            <strong>{{ detail.title }}</strong> · {{ detail.parts.join(' · ') }}
          </template>
          <template v-else>Hover or tap a month for its actual numbers.</template>
        </p>
        <p class="footnote">100 = a typical month at the same location (Cambridge St: its average so far until it has a full year); dashed line = the move.</p>
      </section>

      <section v-else class="drill-card">
        <span class="chip warning">No historical data yet</span>
        <span class="quiet-note">Needs at least one prior year of synced Toast covers data.</span>
      </section>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }

/* Tints: the accent blue and dataviz slot-2 orange as washes over the surface, two steps per side
   (validated 2026-12-07, see app/utils/seasonalTrends.ts). Last year's bar is a quiet grey. */
.season-card {
  --up: rgba(42, 120, 214, 0.32);
  --up-strong: rgba(42, 120, 214, 0.5);
  --down: rgba(235, 104, 52, 0.32);
  --down-strong: rgba(235, 104, 52, 0.5);
  --bar-cur: var(--accent);
  --bar-prior: color-mix(in srgb, var(--ink-3) 45%, transparent);
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 18px 20px 16px;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .season-card {
    --up: rgba(57, 135, 229, 0.32);
    --up-strong: rgba(57, 135, 229, 0.5);
    --down: rgba(217, 89, 38, 0.32);
    --down-strong: rgba(217, 89, 38, 0.5);
  }
}
:root[data-theme="dark"] .season-card {
  --up: rgba(57, 135, 229, 0.32);
  --up-strong: rgba(57, 135, 229, 0.5);
  --down: rgba(217, 89, 38, 0.32);
  --down-strong: rgba(217, 89, 38, 0.5);
}

.headline { margin-bottom: 14px; }
.headline .lead { margin: 0; font-size: 16px; font-weight: 600; color: var(--ink); line-height: 1.4; }
.headline .sub { margin: 4px 0 0; font-size: 13.5px; color: var(--ink-2); }

.legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--ink-2); margin-bottom: 6px; }
.legend > span { display: inline-flex; align-items: center; gap: 5px; }
.swatch { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.swatch.bar-cur { background: var(--bar-cur); }
.swatch.bar-prior { background: var(--bar-prior); }
.swatch.up { background: var(--up-strong); }
.swatch.down { background: var(--down-strong); }

.table-scroll { overflow-x: auto; }
.season-table { width: 100%; min-width: 600px; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
.label-col { width: 112px; }
.year-col { width: 40px; }
.season-table th, .season-table td { padding: 3px 2px; text-align: center; font-size: 12.5px; }
.row-label { text-align: left !important; font-weight: 500; color: var(--ink-2); white-space: nowrap; padding-right: 8px !important; }
.row-label { vertical-align: top; white-space: normal !important; line-height: 1.3; }
th.year { font-size: 11.5px; color: var(--ink-3); font-weight: 400; text-align: left; }
.month-row th { font-size: 11.5px; font-weight: 600; color: var(--ink-3); padding-top: 4px; padding-bottom: 6px; }
.metric-group tr:first-child th, .metric-group tr:first-child td { border-top: 1px solid var(--hair); padding-top: 7px; }
.metric-group tr:last-child th, .metric-group tr:last-child td { padding-bottom: 7px; }
td.move { border-left: 1.5px dashed var(--ink-3); }
td { cursor: default; }

.cell { display: block; margin: 0 1px; padding: 3px 0; border-radius: 5px; color: var(--ink); }
.cell.up { background: var(--up); }
.cell.up.strong { background: var(--up-strong); }
.cell.down { background: var(--down); }
.cell.down.strong { background: var(--down-strong); }
.cell.so-far { outline: 1px dashed var(--ink-3); outline-offset: -1px; }
.cell .mark { font-size: 10px; margin-left: 1px; }
.empty { color: var(--ink-3); }
td.focused .cell, td.focused .empty { box-shadow: 0 0 0 1.5px var(--ink-2); border-radius: 5px; }

.chart-label { vertical-align: bottom; position: relative; font-size: 12px; }
.ref-tick { position: absolute; right: 6px; transform: translateY(50%); font-size: 10.5px; color: var(--ink-3); font-weight: 400; }
.chart-cell { padding: 0 !important; vertical-align: bottom; }
.bars { position: relative; display: flex; align-items: flex-end; justify-content: center; gap: 2px; border-bottom: 1px solid var(--hair); }
.ref-line { position: absolute; left: 0; right: 0; border-top: 1.5px dashed var(--ink-3); opacity: 0.7; pointer-events: none; }
.bar { width: min(14px, 32%); border-radius: 3px 3px 0 0; }
.bar.bar-cur { background: var(--bar-cur); }
.bar.bar-prior { background: var(--bar-prior); }
.bar.so-far { opacity: 0.45; }
.chart-cell.focused .bars { background: var(--surface-alt); }

.detail { margin: 10px 0 0; font-size: 12.5px; color: var(--ink-2); min-height: 1.4em; }
.detail strong { color: var(--ink); font-weight: 600; }
.footnote { margin: 4px 0 0; font-size: 11.5px; color: var(--ink-3); }

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.drill-card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.quiet-note { font-size: 12.5px; color: var(--ink-2); }
</style>
