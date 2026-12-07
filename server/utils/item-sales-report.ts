// Sales › Top Sellers (2026-12-07): the best-selling dishes and drinks over a period, and each item's share of
// sales. Reads daily_toast_item_sales (one row per item per night, server/utils/toast-item-sales.mjs). Every role
// may see it (Kit: a general-access page), so it carries item sales only: no costs, pay or profit.
//
// Shares are of Toast's menu sales for the period (selections after discounts, before tax and tip), which tie to
// the checks' totals to the cent. They are not QBO revenue (QBO also has events booked outside Toast, Stripe, etc.).
import { itemKind } from './toast-item-sales.mjs'
import { restaurantToday } from './capacity-forecast'
import { NEW_LOCATION_START } from './weekly-targets'

export const ITEM_SALES_PERIODS = ['last-week', 'four-weeks', 'month', 'last-month', 'since-opening'] as const
export type ItemSalesPeriod = typeof ITEM_SALES_PERIODS[number]
export type ItemKind = 'food' | 'drink' | 'other'

export interface ItemSalesRow {
  key: string
  name: string
  menuGroup: string | null
  salesCategory: string | null
  kind: ItemKind
  quantity: number
  sales: number
  nights: number
}

export interface ItemSalesReport {
  period: ItemSalesPeriod
  from: string
  to: string
  syncedThrough: string | null
  nights: number
  totals: { all: number, food: number, drink: number, other: number }
  items: ItemSalesRow[]
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() // 0 = Sunday

// The date range for a period, ending no later than yesterday (tonight isn't synced yet).
export function itemSalesRange(period: ItemSalesPeriod, today: string): { from: string, to: string } {
  const yesterday = addDays(today, -1)
  // Last complete service week (Tue–Sun): the most recent Sunday before today.
  const lastSunday = addDays(today, -(dow(today) === 0 ? 7 : dow(today)))
  switch (period) {
    case 'last-week': return { from: addDays(lastSunday, -5), to: lastSunday }
    case 'four-weeks': return { from: addDays(lastSunday, -27), to: lastSunday }
    case 'month': return { from: `${today.slice(0, 7)}-01`, to: yesterday }
    case 'last-month': {
      const first = `${today.slice(0, 7)}-01`
      const end = addDays(first, -1)
      return { from: `${end.slice(0, 7)}-01`, to: end }
    }
    case 'since-opening': return { from: NEW_LOCATION_START, to: yesterday }
  }
}

export function buildItemSalesReport(period: ItemSalesPeriod, today = restaurantToday()): ItemSalesReport {
  const db = useDb()
  const { from, to } = itemSalesRange(period, today)
  const { d: syncedThrough } = db.prepare('SELECT MAX(date) AS d FROM daily_toast_item_sales').get() as { d: string | null }
  // Names, groups and categories from each item's most recent night (a renamed item keeps its newest name).
  const rows = db.prepare(`
    SELECT s.item_key AS key, SUM(s.quantity) AS quantity, SUM(s.net_sales) AS sales, COUNT(*) AS nights,
           l.name, l.menu_group AS menuGroup, l.sales_category AS salesCategory
    FROM daily_toast_item_sales s
    JOIN daily_toast_item_sales l ON l.item_key = s.item_key
      AND l.date = (SELECT MAX(date) FROM daily_toast_item_sales x WHERE x.item_key = s.item_key AND x.date BETWEEN ? AND ?)
    WHERE s.date BETWEEN ? AND ?
    GROUP BY s.item_key
  `).all(from, to, from, to) as Omit<ItemSalesRow, 'kind'>[]
  const { n: nights } = db.prepare(`
    SELECT COUNT(*) AS n FROM (SELECT date FROM daily_toast_item_sales WHERE date BETWEEN ? AND ? GROUP BY date HAVING SUM(net_sales) > 0)
  `).get(from, to) as { n: number }

  const totals = { all: 0, food: 0, drink: 0, other: 0 }
  const items: ItemSalesRow[] = rows.map((r) => {
    const kind = itemKind(r.salesCategory) as ItemKind
    const sales = Math.round(r.sales * 100) / 100
    totals.all += sales
    totals[kind] += sales
    return { ...r, kind, sales, quantity: Math.round(r.quantity * 10) / 10 }
  }).filter(r => r.quantity > 0 || r.sales !== 0)
  items.sort((a, b) => b.sales - a.sales || b.quantity - a.quantity)
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = Math.round(totals[k] * 100) / 100
  return { period, from, to, syncedThrough, nights, totals, items }
}
