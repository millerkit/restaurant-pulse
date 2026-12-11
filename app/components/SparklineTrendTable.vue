<script lang="ts">
// One sparkline per row with a shared week axis, then a Change column (last 4 weeks vs. the 4 before) and any
// extra columns the page supplies, already formatted. Built for Covers & Spend's weekly guests by area and reused
// by FOH Hours' team trends (2026-12-11). Each line has its own scale (with a minimum span, `minSpan` in the row's
// units, so noise in a near-flat series doesn't look like a swing); the Change column gives the honest size.
// Hovering a week in any row highlights it in every row and on the axis; the hovered row shows that point's tip.
// `neutralChange` shows the change in plain ink (FOH: no figure there is better up or down, Kit 2026-12-11).
export interface SparkPoint {
  weekStart: string
  value: number | null
  tip: string                   // "Week of Oct 5: 46.2/night · 6 nights"
}
export interface SparkRow {
  key: string
  label: string
  points: SparkPoint[]
  minSpan?: number              // default 1
  change: { dir: 'up' | 'down' | 'flat', text: string } | null
  cells: string[]               // one per entry in `columns`
}
</script>

<script setup lang="ts">
const props = defineProps<{ rows: SparkRow[], columns: string[], rowHeader: string, caption: string, neutralChange?: boolean }>()

const W = 220
const H = 48
const PAD = 5
const xAt = (i: number, n: number) => PAD + (i * (W - 2 * PAD)) / Math.max(n - 1, 1)
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const hover = ref<{ idx: number, key: string } | null>(null)
const weeks = computed(() => props.rows[0]?.points.map(p => p.weekStart) ?? [])
// Date axis: every 3rd week, anchored on the latest so it is always labeled.
const axisLabels = computed(() => {
  const n = weeks.value.length
  return weeks.value.map((w, i) => ({ i, x: xAt(i, n), label: fmtDate(w), show: (n - 1 - i) % 3 === 0 }))
})

const drawn = computed(() => props.rows.map((r) => {
  const n = r.points.length
  const vals = r.points.map(p => p.value).filter((v): v is number => v != null)
  const lo = vals.length ? Math.min(...vals) : 0
  const hi = vals.length ? Math.max(...vals) : 1
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 1
  const span = Math.max(hi - lo, Math.abs(mean) * 0.2, r.minSpan ?? 1)
  const yMin = (lo + hi) / 2 - span / 2
  const y = (v: number) => H - PAD - ((v - yMin) / span) * (H - 2 * PAD)
  const dots = r.points
    .map((p, i) => ({ idx: i, x: xAt(i, n), value: p.value, y: p.value == null ? 0 : y(p.value) }))
    .filter(d => d.value != null)
  // Break the line across weeks with no value rather than bridging them.
  let path = ''
  let prev = -2
  r.points.forEach((p, i) => {
    if (p.value == null) return
    path += `${prev === i - 1 ? 'L' : 'M'}${xAt(i, n).toFixed(1)},${y(p.value).toFixed(1)} `
    prev = i
  })
  return { row: r, n, dots, path: path.trim() }
}))

function tooltip(r: SparkRow) {
  const h = hover.value
  if (!h || h.key !== r.key) return null
  const p = r.points[h.idx]
  if (!p) return null
  return { text: p.tip, leftPct: (xAt(h.idx, r.points.length) / W) * 100 }
}
const hitW = (n: number) => (W - 2 * PAD) / Math.max(n - 1, 1)
</script>

<template>
  <div class="pl-table-card">
    <table class="pl-table">
      <caption>{{ caption }}</caption>
      <thead>
        <tr>
          <th scope="col">{{ rowHeader }}</th>
          <th scope="col">Trend</th>
          <th scope="col">Change<br><small>last 4 wks vs. prior 4</small></th>
          <th v-for="c in columns" :key="c" scope="col">{{ c }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="d in drawn" :key="d.row.key">
          <th scope="row">{{ d.row.label }}</th>
          <td class="trend-cell">
            <div class="trend-wrap">
              <svg :viewBox="`0 0 ${W} ${H}`" :width="W" :height="H" role="img"
                   :aria-label="`${d.row.label}, by week: ${d.row.points.map(p => p.tip).join('; ')}`"
                   @mouseleave="hover = null">
                <line v-if="hover" class="trend-guide" :x1="xAt(hover.idx, d.n)" :x2="xAt(hover.idx, d.n)" y1="0" :y2="H" />
                <path class="trend-line" :d="d.path" />
                <circle v-for="(p, i) in d.dots" :key="i" class="trend-dot"
                        :class="{ last: i === d.dots.length - 1, hovered: hover?.idx === p.idx }"
                        :cx="p.x" :cy="p.y" :r="hover?.idx === p.idx ? 4 : i === d.dots.length - 1 ? 3.5 : 2" />
                <!-- One invisible hit column per week, so the whole height is hoverable, not just the dot -->
                <rect v-for="(p, i) in d.row.points" :key="`hit-${i}`" class="trend-hit"
                      :x="xAt(i, d.n) - hitW(d.n) / 2" y="0" :width="hitW(d.n)" :height="H"
                      @mouseenter="hover = { idx: i, key: d.row.key }"
                      @click="hover = hover?.idx === i && hover?.key === d.row.key ? null : { idx: i, key: d.row.key }" />
              </svg>
              <div v-if="tooltip(d.row)" class="trend-tip"
                   :class="{ 'edge-left': tooltip(d.row)!.leftPct < 25, 'edge-right': tooltip(d.row)!.leftPct > 75 }"
                   :style="{ left: `${tooltip(d.row)!.leftPct}%` }" role="status">
                {{ tooltip(d.row)!.text }}
              </div>
            </div>
          </td>
          <td class="derived trend-change" :class="neutralChange ? 'neutral' : d.row.change?.dir">
            <template v-if="d.row.change">
              {{ d.row.change.dir === 'up' ? '▲' : d.row.change.dir === 'down' ? '▼' : '►' }} {{ d.row.change.text }}
            </template>
            <template v-else>—</template>
          </td>
          <td v-for="(c, i) in d.row.cells" :key="i" class="derived">{{ c }}</td>
        </tr>
      </tbody>
      <tfoot v-if="weeks.length">
        <tr class="trend-axis-row">
          <th scope="row"><small>Week of</small></th>
          <td class="trend-cell">
            <svg :viewBox="`0 0 ${W} 18`" :width="W" height="18" aria-hidden="true">
              <line v-for="a in axisLabels" :key="`tick-${a.i}`" class="trend-tick"
                    :x1="a.x" :x2="a.x" y1="0" :y2="a.show || hover?.idx === a.i ? 4 : 2.5" />
              <template v-if="hover">
                <text class="trend-axis-label hovered" :x="axisLabels[hover.idx]?.x" y="15"
                      :text-anchor="hover.idx === 0 ? 'start' : hover.idx === weeks.length - 1 ? 'end' : 'middle'">
                  {{ axisLabels[hover.idx]?.label }}
                </text>
              </template>
              <template v-else>
                <text v-for="a in axisLabels.filter(l => l.show)" :key="`lbl-${a.i}`" class="trend-axis-label"
                      :x="a.x" y="15" :text-anchor="a.i === 0 ? 'start' : a.i === weeks.length - 1 ? 'end' : 'middle'">
                  {{ a.label }}
                </text>
              </template>
            </svg>
          </td>
          <td :colspan="columns.length + 1" />
        </tr>
      </tfoot>
    </table>
  </div>
</template>

<style scoped>
/* Same look as Covers & Spend's other tables (its scoped .pl-table rules), repeated here because scoped styles
   don't reach into a child component. */
.pl-table-card { background: var(--surface); border: 1px solid var(--hair); border-radius: 18px; box-shadow: var(--card-shadow); padding: 4px 4px; overflow-x: auto; margin-bottom: 14px; }
table.pl-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 560px; }
.pl-table caption { display: none; }
.pl-table th, .pl-table td { padding: 10px 12px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pl-table th:first-child, .pl-table td:first-child { text-align: left; white-space: normal; }
.pl-table thead th { font-size: 11px; font-weight: 700; letter-spacing: 0.02em; color: #ffffff; background: #3e5c76; border-bottom: 1px solid #2c4459; white-space: normal; padding-top: 16px; padding-bottom: 16px; }
.pl-table tbody th { text-align: left; font-weight: 600; font-size: 13px; color: var(--ink); }
.pl-table tbody tr { border-bottom: 1px solid var(--hair); }
.pl-table tbody tr:last-child { border-bottom: none; }
.derived { font-weight: 600; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.trend-cell svg { display: block; margin: 0 auto; max-width: 100%; }
.trend-line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.trend-dot { fill: var(--accent); }
.trend-change { white-space: nowrap; font-weight: 600; }
.trend-change.up { color: var(--good); }
.trend-change.down { color: var(--shortfall-deep); }
.trend-change.neutral { color: var(--ink-2); }
.trend-dot.last { stroke: var(--surface); stroke-width: 1.5; }
.trend-dot.hovered { stroke: var(--surface); stroke-width: 1.5; }
.trend-wrap { position: relative; width: fit-content; max-width: 100%; margin: 0 auto; }
.trend-hit { fill: transparent; cursor: crosshair; }
.trend-guide { stroke: var(--ink-3, #888); stroke-width: 1; stroke-dasharray: 2 2; opacity: 0.6; }
.trend-tip {
  position: absolute; bottom: calc(100% - 2px); transform: translateX(-50%);
  background: var(--surface); color: var(--ink); border: 1px solid var(--border);
  border-radius: 6px; padding: 3px 8px; font-size: 0.78rem; white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12); pointer-events: none; z-index: 2;
}
.trend-tip.edge-left { transform: translateX(-12%); }
.trend-tip.edge-right { transform: translateX(-88%); }
.trend-axis-row th, .trend-axis-row td { padding-top: 0; padding-bottom: 6px; border-bottom: none; }
.trend-axis-row th small { font-weight: 400; color: var(--ink-3, #888); }
.trend-tick { stroke: var(--ink-3, #888); stroke-width: 1; }
.trend-axis-label { font-size: 10px; fill: var(--ink-3, #888); }
.trend-axis-label.hovered { fill: var(--ink); font-weight: 600; }
</style>
