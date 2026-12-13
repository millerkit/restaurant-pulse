// Benefits Management tracks 2027 enrollment only (Kit, 2026-12-13): a person can now be marked as
// having waived the group plan. benefit_elections.waived = 1 with no tiers; picking a tier clears it.
// Waived rows carry no tiers, so the budget (loadElections) never counts them.
// Safe to re-run.
export function up(db, log) {
  const cols = db.prepare("PRAGMA table_info('benefit_elections')").all()
  if (!cols.length) {
    log('benefit_elections missing; skipped (0034 creates it)')
    return
  }
  if (!cols.some(c => c.name === 'waived')) {
    db.exec('ALTER TABLE benefit_elections ADD COLUMN waived INTEGER NOT NULL DEFAULT 0')
    log('benefit_elections.waived added')
  } else {
    log('benefit_elections.waived already there')
  }
}
