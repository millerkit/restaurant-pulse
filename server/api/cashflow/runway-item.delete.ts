// Removes a one-off cash item from the Cash & Loans runway.
export default defineEventHandler((event) => {
  const id = Number(getQuery(event).id)
  if (!Number.isInteger(id)) throw createError({ statusCode: 400, statusMessage: 'id is required' })
  const r = useDb().prepare('DELETE FROM cash_runway_items WHERE id = ?').run(id)
  if (r.changes === 0) throw createError({ statusCode: 404, statusMessage: 'Item not found' })
  return { deleted: id }
})
