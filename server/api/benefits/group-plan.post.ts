// Saves a plan year's premiums and the company's share (2026-12-12), then re-prices the budget's
// benefit lines. Rates are monthly premiums per coverage tier; shares are percents.
import { refreshForecastsAfterChange } from '../../utils/capacity-forecast'

type Body = {
  year: number
  medical: { employee: number, two: number, children: number, family: number }
  dental: { employee: number, two: number, children: number, family: number }
  employeeSharePct: number
  dependentSharePct: number
  monthlyFee: number
}

export default defineEventHandler(async (event) => {
  const b = await readBody<Body>(event)
  if (!Number.isInteger(b?.year)) throw createError({ statusCode: 400, statusMessage: 'year is required' })
  const nums = [b.monthlyFee, b.medical?.employee, b.medical?.two, b.medical?.children, b.medical?.family, b.dental?.employee, b.dental?.two, b.dental?.children, b.dental?.family]
  if (nums.some(v => typeof v !== 'number' || !(v >= 0))) throw createError({ statusCode: 400, statusMessage: 'Every premium and the fee must be zero or more' })
  for (const p of [b.employeeSharePct, b.dependentSharePct]) {
    if (typeof p !== 'number' || !(p >= 0 && p <= 100)) throw createError({ statusCode: 400, statusMessage: 'Shares must be 0-100%' })
  }
  const db = useDb()
  const r = db.prepare(`
    UPDATE benefit_group_plans SET medical_employee = ?, medical_two = ?, medical_children = ?, medical_family = ?,
      dental_employee = ?, dental_two = ?, dental_children = ?, dental_family = ?,
      employee_share_pct = ?, dependent_share_pct = ?, monthly_fee = ?, updated_at = ?
    WHERE year = ?
  `).run(b.medical.employee, b.medical.two, b.medical.children, b.medical.family, b.dental.employee, b.dental.two, b.dental.children, b.dental.family,
    b.employeeSharePct, b.dependentSharePct, b.monthlyFee, new Date().toISOString(), b.year)
  if (!r.changes) throw createError({ statusCode: 404, statusMessage: `No group plan for ${b.year}` })
  refreshForecastsAfterChange(db, useRuntimeConfig().qbo?.syncTimeZone)
  return { ok: true }
})
