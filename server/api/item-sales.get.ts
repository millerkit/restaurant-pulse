// JSON for Sales › Top Sellers. ?period= one of ITEM_SALES_PERIODS (default last-week). Item sales only, no costs,
// so every role may call it (shared/utils/access.ts, SALES_API).
import { ITEM_SALES_PERIODS, buildItemSalesReport, type ItemSalesPeriod } from '../utils/item-sales-report'

export default defineEventHandler((event) => {
  const { period } = getQuery(event)
  const p = (ITEM_SALES_PERIODS as readonly string[]).includes(String(period)) ? period as ItemSalesPeriod : 'last-week'
  return buildItemSalesReport(p)
})
