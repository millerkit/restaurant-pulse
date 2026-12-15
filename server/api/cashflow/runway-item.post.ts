// Adds a one-off cash item to the Cash & Loans runway: + money in (a sale, an owner contribution), − money out.
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export default defineEventHandler(async (event) => {
  const b = await readBody<{ month?: string, label?: string, amount?: number }>(event)
  if (!b || !MONTH.test(b.month ?? '')) throw createError({ statusCode: 400, statusMessage: 'month must be YYYY-MM' })
  const label = typeof b.label === 'string' ? b.label.trim().slice(0, 80) : ''
  if (!label) throw createError({ statusCode: 400, statusMessage: 'Give the item a name' })
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount) || b.amount === 0) {
    throw createError({ statusCode: 400, statusMessage: 'amount must be a non-zero number' })
  }
  const r = useDb().prepare('INSERT INTO cash_runway_items (month, label, amount, created_at) VALUES (?, ?, ?, ?)')
    .run(b.month, label, b.amount, new Date().toISOString())
  return { id: Number(r.lastInsertRowid) }
})
