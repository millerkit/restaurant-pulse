// Marks a loan_schedule installment as paid early out of the Loan Reserve (loan_schedule.withdrawn_on),
// so the Cash & Loans reserve projection doesn't subtract it again on its due date. The early withdrawal
// must be in the uploaded bank register for the same amount, on or after --paid; until then the
// installment still counts as a draw. The due date (payment_date) and the budget are unchanged.
//
//   node scripts/mark-loan-prepaid.mjs --loan=jones --due=2027-01-15 --paid=2026-12-14           # dry run
//   node scripts/mark-loan-prepaid.mjs --loan=jones --due=2027-01-15 --paid=2026-12-14 --apply
//   node scripts/mark-loan-prepaid.mjs --loan=jones --due=2027-01-15 --clear --apply              # undo
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const arg = name => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1]
const loan = arg('loan'), due = arg('due'), paid = arg('paid')
const clear = args.includes('--clear'), apply = args.includes('--apply')
const iso = /^\d{4}-\d{2}-\d{2}$/
if (!loan || !iso.test(due ?? '') || (!clear && !iso.test(paid ?? ''))) {
  console.error('Usage: --loan=<key> --due=YYYY-MM-DD (--paid=YYYY-MM-DD | --clear) [--apply]')
  process.exit(1)
}
if (!clear && paid > due) { console.error('--paid is after --due'); process.exit(1) }
const dbPath = join(rootDir, 'data', 'restaurant.sqlite')
if (!existsSync(dbPath)) { console.error(`Database not found at ${dbPath}`); process.exit(1) }

const db = new Database(dbPath)
if (!db.prepare("PRAGMA table_info('loan_schedule')").all().some(c => c.name === 'withdrawn_on')) {
  console.error('loan_schedule.withdrawn_on missing: run migrations first (0037).'); process.exit(1)
}
const rows = db.prepare("SELECT * FROM loan_schedule WHERE loan_key = ? AND payment_date = ? AND payment_type = 'regular'").all(loan, due)
if (rows.length !== 1) { console.error(`Expected one regular ${loan} row due ${due}, found ${rows.length}.`); process.exit(1) }
const row = rows[0]
const next = clear ? null : paid
console.log(`${row.lender} due ${row.payment_date}: $${row.total_payment.toFixed(2)} (interest ${row.interest}, principal ${row.principal})`)
console.log(`withdrawn_on: ${row.withdrawn_on ?? '(none)'} -> ${next ?? '(none)'}`)
if (!apply) { console.log('Dry run. Add --apply to save.'); process.exit(0) }
db.prepare('UPDATE loan_schedule SET withdrawn_on = ? WHERE id = ?').run(next, row.id)
console.log('Saved.')
