// Inputs for the Cash & Loans runway (app/utils/cashRunway.ts does the math in the page): the operating
// balance the owners entered, one-off cash items, and gift card cash by month (sold − comped − redeemed on
// QBO 2440) so a future month can borrow last year's same month. Owner-only (default deny).
export default defineEventHandler(() => {
  const db = useDb()
  let balance: { asOf: string, amount: number, updatedAt: string } | null = null
  let items: { id: number, month: string, label: string, amount: number }[] = []
  try {
    const b = db.prepare('SELECT as_of, amount, updated_at FROM cash_runway_balance WHERE id = 1').get() as { as_of: string, amount: number, updated_at: string } | undefined
    if (b) balance = { asOf: b.as_of, amount: b.amount, updatedAt: b.updated_at }
    items = db.prepare('SELECT id, month, label, amount FROM cash_runway_items ORDER BY month, id').all() as typeof items
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      throw createError({ statusCode: 500, statusMessage: 'Cash runway tables are missing — database migrations have not been applied (see Settings)' })
    }
    throw err
  }
  const giftCardNetByMonth: Record<string, number> = {}
  let giftCardThrough: string | null = null
  try {
    const rows = db.prepare(`SELECT substr(date, 1, 7) AS month, SUM(sold - comped - redeemed) AS net FROM gift_card_activity GROUP BY month`).all() as { month: string, net: number }[]
    for (const r of rows) giftCardNetByMonth[r.month] = Math.round(r.net * 100) / 100
    giftCardThrough = (db.prepare('SELECT through_date FROM gift_card_sync WHERE id = 1').get() as { through_date: string } | undefined)?.through_date ?? null
  } catch { /* gift card sync not migrated */ }
  return { balance, items, giftCardNetByMonth, giftCardThrough }
})
