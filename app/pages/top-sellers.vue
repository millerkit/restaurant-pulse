<script setup lang="ts">
import site from '~/config/site.json'

useHead({ title: `${site.restaurantName} — Top Sellers` })

// Sales › Top Sellers (2026-12-07): the best-selling dishes and drinks over a period and each one's share of
// sales. Every role sees it. Data: /api/item-sales (server/utils/item-sales-report.ts).
type Kind = 'food' | 'drink' | 'other'
type Item = { key: string, name: string, menuGroup: string | null, salesCategory: string | null, kind: Kind, quantity: number, sales: number, nights: number }
type Report = {
  period: string, from: string, to: string, syncedThrough: string | null, nights: number
  totals: { all: number, food: number, drink: number, other: number }
  items: Item[]
}

const PERIODS = [
  { key: 'last-week', label: 'Last week' },
  { key: 'four-weeks', label: 'Last 4 weeks' },
  { key: 'month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'since-opening', label: 'Since opening' }
] as const
type PeriodKey = typeof PERIODS[number]['key']
const period = usePageTab<PeriodKey>(PERIODS.map(p => p.key), 'last-week')

const { data, pending, error, refresh } = await useFetch<Report>('/api/item-sales', { query: { period }, lazy: true })

// Rank by sales (default) or by number sold.
const rankBy = ref<'sales' | 'quantity'>('sales')
const sortItems = (list: Item[]) => [...list].sort((a, b) =>
  rankBy.value === 'sales' ? b.sales - a.sales || b.quantity - a.quantity : b.quantity - a.quantity || b.sales - a.sales)

// Drinks filter, by Toast's sales category.
const DRINK_FILTERS = [
  { key: 'all', label: 'All', match: (_c: string) => true },
  { key: 'cocktails', label: 'Cocktails & spirits', match: (c: string) => c === 'liquor' },
  { key: 'wine', label: 'Wine', match: (c: string) => c === 'wine' },
  { key: 'beer', label: 'Beer', match: (c: string) => c === 'bottled beer' },
  { key: 'na', label: 'Non-alcoholic', match: (c: string) => c === 'na beverage' }
] as const
const drinkFilter = ref<typeof DRINK_FILTERS[number]['key']>('all')

const items = computed(() => data.value?.items ?? [])
const dishes = computed(() => sortItems(items.value.filter(i => i.kind === 'food')))
const drinks = computed(() => {
  const f = DRINK_FILTERS.find(d => d.key === drinkFilter.value)!
  return sortItems(items.value.filter(i => i.kind === 'drink' && f.match((i.salesCategory ?? '').toLowerCase())))
})
const others = computed(() => sortItems(items.value.filter(i => i.kind === 'other')))

const SHOW_FIRST = 15
const showAll = reactive({ food: false, drink: false })
watch([period, drinkFilter], () => { showAll.food = false; showAll.drink = false })

const total = computed(() => data.value?.totals.all ?? 0)
const share = (amount: number) => total.value > 0 ? amount / total.value : 0

// Top 10 dishes' part of all dish sales: how concentrated the menu is.
const top10DishShare = computed(() => {
  const food = data.value?.totals.food ?? 0
  if (food <= 0) return null
  const top = [...items.value.filter(i => i.kind === 'food')].sort((a, b) => b.sales - a.sales).slice(0, 10)
  return top.reduce((s, i) => s + i.sales, 0) / food
})

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const pct = (f: number) => {
  const p = f * 100
  if (p > 0 && p < 0.1) return '<0.1%'
  return `${p < 10 ? p.toFixed(1) : Math.round(p)}%`
}
const qty = (n: number) => Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1)
const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const rangeLabel = computed(() => {
  const d = data.value
  if (!d) return ''
  const to = d.syncedThrough && d.syncedThrough < d.to ? d.syncedThrough : d.to
  return `${shortDate(d.from)} – ${shortDate(to)} · ${d.nights} ${d.nights === 1 ? 'night' : 'nights'}`
})

const lists = computed(() => [
  { kind: 'food' as const, title: 'Dishes', total: data.value?.totals.food ?? 0, rows: dishes.value },
  { kind: 'drink' as const, title: 'Drinks', total: data.value?.totals.drink ?? 0, rows: drinks.value }
])
// Bars are scaled to the biggest share in that list so the shape is readable; the % says the real share.
const barWidth = (rows: Item[], i: Item) => {
  const max = Math.max(...rows.map(r => rankBy.value === 'sales' ? r.sales : r.quantity), 0)
  const v = rankBy.value === 'sales' ? i.sales : i.quantity
  return max > 0 ? `${Math.max(2, Math.round((v / max) * 100))}%` : '0%'
}
</script>

<template>
  <div>
    <PageHeader
      page-name="Top Sellers"
      description="Our best-selling dishes and drinks, and how much of sales each one brings in."
      @synced="refresh()"
    />

    <PageTabs v-model="period" :tabs="[...PERIODS]" label="Period" />

    <div v-if="pending && !data" class="state-note">Loading…</div>
    <div v-else-if="error" class="card">
      <span class="chip critical">Couldn't load item sales</span>
      <span class="quiet-note">{{ error.message }}</span>
    </div>
    <div v-else-if="data && total <= 0" class="card">
      <span class="chip warning">No item sales for this period yet</span>
      <span class="quiet-note">Item sales come from Toast with the nightly sync.</span>
    </div>

    <template v-else-if="data">
      <p class="range">{{ rangeLabel }}</p>

      <div class="stats">
        <div class="stat">
          <span class="stat-label">Menu sales</span>
          <span class="stat-value">{{ money(data.totals.all) }}</span>
          <span class="stat-note">{{ money(data.nights ? data.totals.all / data.nights : 0) }} a night</span>
        </div>
        <div class="stat">
          <span class="stat-label">Dishes</span>
          <span class="stat-value">{{ money(data.totals.food) }}</span>
          <span class="stat-note">{{ pct(share(data.totals.food)) }} of sales</span>
        </div>
        <div class="stat">
          <span class="stat-label">Drinks</span>
          <span class="stat-value">{{ money(data.totals.drink) }}</span>
          <span class="stat-note">{{ pct(share(data.totals.drink)) }} of sales</span>
        </div>
        <div v-if="top10DishShare != null" class="stat">
          <span class="stat-label">Top 10 dishes</span>
          <span class="stat-value">{{ pct(top10DishShare) }}</span>
          <span class="stat-note">of all dish sales</span>
        </div>
      </div>

      <div class="rank-by" role="radiogroup" aria-label="Rank by">
        <span class="rank-label">Rank by</span>
        <button type="button" role="radio" :aria-checked="rankBy === 'sales'" :class="{ on: rankBy === 'sales' }" @click="rankBy = 'sales'">Sales</button>
        <button type="button" role="radio" :aria-checked="rankBy === 'quantity'" :class="{ on: rankBy === 'quantity' }" @click="rankBy = 'quantity'">Number sold</button>
      </div>

      <div class="lists">
        <section v-for="list in lists" :key="list.kind" class="card list-card">
          <header class="list-head">
            <h2>{{ list.title }}</h2>
            <span class="list-total">{{ money(list.total) }} · {{ pct(share(list.total)) }} of sales</span>
          </header>
          <div v-if="list.kind === 'drink'" class="filters" role="group" aria-label="Kind of drink">
            <button
              v-for="f in DRINK_FILTERS" :key="f.key" type="button"
              :class="{ on: drinkFilter === f.key }" :aria-pressed="drinkFilter === f.key"
              @click="drinkFilter = f.key"
            >{{ f.label }}</button>
          </div>

          <table v-if="list.rows.length" class="items">
            <thead>
              <tr>
                <th class="rank" scope="col">#</th>
                <th class="name" scope="col">Item</th>
                <th class="num" scope="col">Sold</th>
                <th class="num" scope="col">Sales</th>
                <th class="share" scope="col">Share of sales</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(i, idx) in (showAll[list.kind] ? list.rows : list.rows.slice(0, SHOW_FIRST))" :key="i.key">
                <td class="rank">{{ idx + 1 }}</td>
                <td class="name">
                  <span class="item-name">{{ i.name }}</span>
                  <span v-if="i.menuGroup" class="group">{{ i.menuGroup }}</span>
                </td>
                <td class="num">{{ qty(i.quantity) }}</td>
                <td class="num">{{ money(i.sales) }}</td>
                <td class="share">
                  <span class="share-bar" aria-hidden="true"><span :style="{ width: barWidth(list.rows, i) }"></span></span>
                  <span class="share-pct">{{ pct(share(i.sales)) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="quiet-note">Nothing sold in this period.</p>

          <button
            v-if="list.rows.length > SHOW_FIRST" type="button" class="more"
            @click="showAll[list.kind] = !showAll[list.kind]"
          >{{ showAll[list.kind] ? 'Show top 15' : `Show all ${list.rows.length}` }}</button>
        </section>
      </div>

      <details v-if="others.length" class="card other">
        <summary>
          Events, retail and holiday items: {{ money(data.totals.other) }} ({{ pct(share(data.totals.other)) }} of sales), not ranked
        </summary>
        <table class="items">
          <tbody>
            <tr v-for="i in others" :key="i.key">
              <td class="name">
                <span class="item-name">{{ i.name }}</span>
                <span v-if="i.salesCategory" class="group">{{ i.salesCategory }}</span>
              </td>
              <td class="num">{{ qty(i.quantity) }}</td>
              <td class="num">{{ money(i.sales) }}</td>
              <td class="num">{{ pct(share(i.sales)) }}</td>
            </tr>
          </tbody>
        </table>
      </details>

      <p class="footnote">Toast sales after discounts, before tax and tip; share is of all menu sales in the period.</p>
    </template>
  </div>
</template>

<style scoped>
.state-note { padding: 40px 0; text-align: center; color: var(--ink-3); font-size: 14px; }
.range { margin: -8px 0 12px; font-size: 13px; color: var(--ink-2); }

.card {
  background: var(--surface);
  border: 1px solid var(--hair);
  border-radius: 18px;
  box-shadow: var(--card-shadow);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.quiet-note { font-size: 12.5px; color: var(--ink-2); margin: 0; }

.rank-by { display: flex; align-items: center; gap: 4px; margin: 4px 0 12px; font-size: 12.5px; }
.rank-label { color: var(--ink-3); font-weight: 600; margin-right: 4px; }
.rank-by button, .filters button {
  font: inherit; font-size: 12.5px; font-weight: 600; padding: 4px 11px; border-radius: 999px;
  border: 1px solid var(--hair); background: var(--surface); color: var(--ink-2); cursor: pointer;
}
.rank-by button.on, .filters button.on { background: var(--ink); border-color: var(--ink); color: var(--surface); }
.rank-by button:focus-visible, .filters button:focus-visible, .more:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.lists { display: grid; grid-template-columns: 1fr; gap: 14px; align-items: start; }
@media (min-width: 1100px) { .lists { grid-template-columns: 1fr 1fr; } }

.list-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.list-head h2 { margin: 0; font-size: 16px; font-weight: 700; color: var(--ink); }
.list-total { font-size: 12.5px; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.filters { display: flex; flex-wrap: wrap; gap: 5px; }

.items { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13px; }
.items th { font-size: 11.5px; font-weight: 600; color: var(--ink-3); text-align: left; padding: 0 6px 6px; }
.items td { border-top: 1px solid var(--hair); padding: 7px 6px; vertical-align: middle; color: var(--ink); }
.items .rank { width: 24px; color: var(--ink-3); text-align: right; padding-right: 8px; }
.items .num { text-align: right; white-space: nowrap; }
.items th.num { text-align: right; }
.items .name { min-width: 0; }
.item-name { display: block; font-weight: 600; }
.group { display: block; font-size: 11.5px; color: var(--ink-3); }
.items .share { width: 34%; }
.share { white-space: nowrap; }
.share-bar { display: inline-block; vertical-align: middle; width: calc(100% - 52px); max-width: 140px; height: 8px; background: var(--surface-alt); border-radius: 4px; overflow: hidden; }
.share-bar > span { display: block; height: 100%; background: var(--accent); border-radius: 4px; }
.share-pct { display: inline-block; width: 46px; text-align: right; font-size: 12.5px; color: var(--ink-2); }

.more { align-self: flex-start; font: inherit; font-size: 12.5px; font-weight: 600; color: var(--accent); background: none; border: none; padding: 2px 0; cursor: pointer; }

.other { margin-top: 14px; }
.other summary { cursor: pointer; font-size: 13px; color: var(--ink-2); font-weight: 600; }

.footnote { margin: 12px 0 0; font-size: 11.5px; color: var(--ink-3); }

@media (max-width: 760px) {
  .items .share { width: auto; }
  .share-bar { display: none; }
  .card { padding: 14px 12px; }
}
</style>
