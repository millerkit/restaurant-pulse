// Cash runway on Cash & Loans (2026-12-15, Kit): the operating checking balance the month-by-month runway starts from
// (cash_runway_balance, single row) and one-off cash items by month (cash_runway_items: the Mass Ave sale, an owner
// contribution, a grant). Owner-entered; the app has no bank feed for the operating account. Safe to re-run.
export function up(db, log) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cash_runway_balance (
      id          INTEGER PRIMARY KEY CHECK (id = 1),
      as_of       TEXT NOT NULL,
      amount      REAL NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cash_runway_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      month       TEXT NOT NULL,
      label       TEXT NOT NULL,
      amount      REAL NOT NULL,
      created_at  TEXT NOT NULL
    );
  `)
  log('cash_runway_balance and cash_runway_items ready')
}
