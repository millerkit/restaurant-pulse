// A loan installment can leave the Loan Reserve well before its due date (Kit paid the Jones note twice
// on 2026-12-14 and applied the second payment to the Jan 15, 2027 installment). loan_schedule.withdrawn_on
// records that date, so the reserve projection matches the early withdrawal to the installment instead of
// subtracting it again on the due date. payment_date (the accounting date) is unchanged.
// Set it with scripts/mark-loan-prepaid.mjs. Safe to re-run.
export function up(db, log) {
  const cols = db.prepare("PRAGMA table_info('loan_schedule')").all()
  if (!cols.length) {
    log('loan_schedule missing; skipped')
    return
  }
  if (!cols.some(c => c.name === 'withdrawn_on')) {
    db.exec('ALTER TABLE loan_schedule ADD COLUMN withdrawn_on TEXT')
    log('loan_schedule.withdrawn_on added')
  } else {
    log('loan_schedule.withdrawn_on already there')
  }
}
