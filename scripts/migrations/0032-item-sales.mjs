// Per-item, per-night Toast sales for the Sales › Top Sellers page (2026-12-07): which dishes and drinks
// sell best and how much of sales each brings in. Filled by the nightly Toast sync going forward (same
// orders, no extra call) and by scripts/backfill-toast-item-sales.mjs for history (run by hand). Safe to re-run.
export function up(db, log) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_toast_item_sales (
      date            TEXT NOT NULL,
      item_key        TEXT NOT NULL,
      name            TEXT NOT NULL,
      menu_group      TEXT,
      sales_category  TEXT,
      quantity        REAL NOT NULL,
      net_sales       REAL NOT NULL,
      gross_sales     REAL NOT NULL,
      synced_at       TEXT NOT NULL,
      PRIMARY KEY (date, item_key)
    );
  `)
  log('daily_toast_item_sales ready')
}
