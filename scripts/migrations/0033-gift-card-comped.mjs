// Comped gift cards (2026-12-11): per-day face value of cards given away free (press/media), found by the
// gift card sync on QBO 4910 by memo. The cushion counts sold - comped, since comped cards bring in no cash.
// Safe to re-run.
export function up(db, log) {
  const cols = db.prepare("PRAGMA table_info('gift_card_activity')").all()
  if (!cols.some(c => c.name === 'comped')) {
    db.exec('ALTER TABLE gift_card_activity ADD COLUMN comped REAL NOT NULL DEFAULT 0')
    log('gift_card_activity.comped added')
  } else {
    log('gift_card_activity.comped already there')
  }
}
