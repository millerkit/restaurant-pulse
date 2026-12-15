// Saves the operating checking balance the Cash & Loans runway starts from (single row).
const ISO = /^\d{4}-\d{2}-\d{2}$/
export default defineEventHandler(async (event) => {
  const b = await readBody<{ asOf?: string, amount?: number }>(event)
  if (!b || !ISO.test(b.asOf ?? '') || Number.isNaN(Date.parse(`${b.asOf}T00:00:00Z`))) {
    throw createError({ statusCode: 400, statusMessage: 'asOf must be YYYY-MM-DD' })
  }
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount)) {
    throw createError({ statusCode: 400, statusMessage: 'amount must be a number' })
  }
  useDb().prepare(`
    INSERT INTO cash_runway_balance (id, as_of, amount, updated_at) VALUES (1, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET as_of = excluded.as_of, amount = excluded.amount, updated_at = excluded.updated_at
  `).run(b.asOf, b.amount, new Date().toISOString())
  return { asOf: b.asOf, amount: b.amount }
})
