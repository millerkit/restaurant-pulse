// Taxable tips follow sales (2026-12-12): tips reported through payroll are budgeted as a share of
// dine-in sales. taxable_tips_pct NULL = follow the trailing actuals (server/utils/taxable-tips.ts);
// a typed value pins it. taxable_tips_per_payroll (the old typed $/week) is no longer read.
// Safe to re-run.
export function up(db, log) {
  const cols = db.prepare("PRAGMA table_info('labor_tax_rates')").all()
  if (!cols.some(c => c.name === 'taxable_tips_pct')) {
    db.exec('ALTER TABLE labor_tax_rates ADD COLUMN taxable_tips_pct REAL')
    log('labor_tax_rates.taxable_tips_pct added')
  } else {
    log('labor_tax_rates.taxable_tips_pct already there')
  }
}
