// Saves one person's group plan coverage for a plan year (2026-12-12). Both tiers null removes the
// row, unless waived: a waived person keeps a row with no tiers (2026-12-13); picking a tier clears it. Re-prices the budget's benefit lines right away (server/utils/group-benefits.ts).
import { DENTAL_TIERS, MEDICAL_TIERS, type DentalTier, type MedicalTier } from '#shared/utils/group-benefits'
import { refreshForecastsAfterChange } from '../../utils/capacity-forecast'

type Body = { year: number, guid: string, medicalTier: MedicalTier | null, dentalTier: DentalTier | null, fromMonth?: number, waived?: boolean, companyPaid?: boolean }

export default defineEventHandler(async (event) => {
  const b = await readBody<Body>(event)
  if (!Number.isInteger(b?.year) || typeof b.guid !== 'string' || !b.guid) {
    throw createError({ statusCode: 400, statusMessage: 'year and guid are required' })
  }
  if (b.medicalTier != null && !MEDICAL_TIERS.includes(b.medicalTier)) throw createError({ statusCode: 400, statusMessage: 'Unknown medical tier' })
  if (b.dentalTier != null && !DENTAL_TIERS.includes(b.dentalTier)) throw createError({ statusCode: 400, statusMessage: 'Unknown dental tier' })
  const fromMonth = b.fromMonth == null ? 1 : Number(b.fromMonth)
  if (!Number.isInteger(fromMonth) || fromMonth < 1 || fromMonth > 12) throw createError({ statusCode: 400, statusMessage: 'fromMonth must be 1-12' })

  const db = useDb()
  if (!db.prepare('SELECT 1 FROM benefit_group_plans WHERE year = ?').get(b.year)) {
    throw createError({ statusCode: 404, statusMessage: `No group plan for ${b.year}` })
  }
  if (!db.prepare('SELECT 1 FROM toast_employees WHERE guid = ?').get(b.guid)) {
    throw createError({ statusCode: 404, statusMessage: 'Unknown employee' })
  }
  const hasTier = b.medicalTier != null || b.dentalTier != null
  const waived = !hasTier && b.waived === true
  if (!hasTier && !waived) {
    db.prepare('DELETE FROM benefit_elections WHERE year = ? AND employee_guid = ?').run(b.year, b.guid)
  } else {
    db.prepare(`
      INSERT INTO benefit_elections (year, employee_guid, medical_tier, dental_tier, from_month, waived, company_paid, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (year, employee_guid) DO UPDATE SET
        medical_tier = excluded.medical_tier, dental_tier = excluded.dental_tier,
        from_month = excluded.from_month, waived = excluded.waived,
        company_paid = excluded.company_paid, updated_at = excluded.updated_at
    `).run(b.year, b.guid, b.medicalTier ?? null, b.dentalTier ?? null, fromMonth, waived ? 1 : 0, hasTier && b.companyPaid === true ? 1 : 0, new Date().toISOString())
  }
  refreshForecastsAfterChange(db, useRuntimeConfig().qbo?.syncTimeZone)
  return { ok: true }
})
