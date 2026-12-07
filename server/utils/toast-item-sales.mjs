// Pure transform (plain JS, so the nightly sync and scripts/backfill-toast-item-sales.mjs share it, same
// reasoning as toast-server-sales.mjs): one business date's Toast orders (/orders/v2/ordersBulk) -> one row
// per menu item, for Sales › Top Sellers (2026-12-07).
//
//  - every non-deleted, non-voided order and check, any time of day (the page splits food / drinks / other by
//    Toast's sales category, so daytime retail and gift-card-like oddities land in "other");
//  - a selection's `price` is its line total after discounts, modifiers included, quantity applied; summed it
//    equals the checks' `amount` to the cent (checked 2026-12-05: $12,159.51 both ways; a night with a gift card
//    sold differs by that card). preDiscountPrice = gross;
//  - voided selections are left out, and so are gift cards sold/reloaded and house-account payments (not sales);
//  - "Pre-Paid Chef's Counter" rung at $0 only opens a seat's order: the money is on a "Day Of Chef's Counter"
//    selection (the bulk Stripe check), so counting both would double the tickets (see toast-metrics-sync.ts);
//  - an item is keyed by its Toast item guid; an open item (selectionType OPEN_ITEM, typed-in name) by its name.

// Toast sales category name -> the page's grouping. Anything else (events, catering, retail, holiday
// take-home) is "other": sold, counted in the total, not ranked against the dinner menu.
export function itemKind(salesCategory) {
  const c = (salesCategory ?? '').trim().toLowerCase()
  if (c === 'food') return 'food'
  if (['wine', 'bottled beer', 'liquor', 'na beverage'].includes(c)) return 'drink'
  return 'other'
}

// names: { categories: Map<guid, name>, groups: Map<guid, name> }
export function aggregateItemSales(orders, names = { categories: new Map(), groups: new Map() }) {
  const byItem = new Map()
  for (const o of orders) {
    if (o.deleted || o.voided) continue
    for (const c of o.checks ?? []) {
      if (c.deleted || c.voided) continue
      for (const s of c.selections ?? []) {
        if (s.voided) continue
        // Gift cards sold or reloaded (TOAST_CARD_SELL / _RELOAD) and house-account payments are money taken in,
        // not sales: a gift card is a liability until redeemed (QBO 2440), so it's left out entirely.
        if (s.toastGiftCard || s.giftCardSelectionInfo || /^(TOAST_CARD_|HOUSE_ACCOUNT)/.test(s.selectionType ?? '')) continue
        const name = (s.displayName ?? '').replace(/\s+/g, ' ').trim() || 'Unnamed item'
        const price = s.price ?? 0
        if (price === 0 && /^pre-?paid chef.?s counter$/i.test(name)) continue
        const isOpen = s.selectionType === 'OPEN_ITEM' || !s.item?.guid
        const key = isOpen ? `open:${name.toLowerCase()}` : s.item.guid
        const r = byItem.get(key) ?? {
          itemKey: key,
          name,
          menuGroup: names.groups.get(s.itemGroup?.guid) ?? null,
          salesCategory: names.categories.get(s.salesCategory?.guid) ?? null,
          quantity: 0,
          netSales: 0,
          grossSales: 0
        }
        r.quantity += s.quantity ?? 1
        r.netSales += price
        r.grossSales += s.preDiscountPrice ?? price
        byItem.set(key, r)
      }
    }
  }
  return [...byItem.values()].map(r => ({ ...r, netSales: Math.round(r.netSales * 100) / 100, grossSales: Math.round(r.grossSales * 100) / 100 }))
}
