// The company pays an owner's whole premium (Kit, 2026-12-26): benefit_elections.company_paid = 1
// means no employee share, and the full premium is budgeted on 6067 Shareholder Health & Dental
// instead of 6062 (server/utils/group-benefits.ts). Set per person on Benefits Management.
// Safe to re-run.
export function up(db, log) {
  const cols = db.prepare("PRAGMA table_info('benefit_elections')").all()
  if (!cols.length) {
    log('benefit_elections missing; skipped (0034 creates it)')
    return
  }
  if (!cols.some(c => c.name === 'company_paid')) {
    db.exec('ALTER TABLE benefit_elections ADD COLUMN company_paid INTEGER NOT NULL DEFAULT 0')
    log('benefit_elections.company_paid added')
  } else {
    log('benefit_elections.company_paid already there')
  }
}
