// Group health and dental plan (2026-12-12): Urban Hearth moves from the ICHRA to a group plan on
// Jan 1, 2027. benefit_group_plans holds a plan year's monthly premium by coverage tier and the
// company's share; benefit_elections holds each person's coverage for that year. Their company
// share drives the budget's 6062 (medical) and 6061 (dental) lines, and the ICHRA lines (6065,
// 6066) are $0 in any year a plan covers (server/utils/group-benefits.ts). Seeds the 2027 rates
// from HSA Insurance final proposal #7067283 (12/11/2026): Tufts Health Direct Silver 2000 and Delta
// Dental Premier Family Value, plus HSA Insurance's $15 monthly service fee.
// Safe to re-run.
export function up(db, log) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS benefit_group_plans (
      year                 INTEGER PRIMARY KEY,
      medical_name         TEXT,
      dental_name          TEXT,
      medical_employee     REAL NOT NULL DEFAULT 0,
      medical_two          REAL NOT NULL DEFAULT 0,
      medical_children     REAL NOT NULL DEFAULT 0,
      medical_family       REAL NOT NULL DEFAULT 0,
      dental_employee      REAL NOT NULL DEFAULT 0,
      dental_two           REAL NOT NULL DEFAULT 0,
      dental_children      REAL NOT NULL DEFAULT 0,
      dental_family        REAL NOT NULL DEFAULT 0,
      employee_share_pct   REAL NOT NULL DEFAULT 0,
      dependent_share_pct  REAL NOT NULL DEFAULT 0,
      monthly_fee          REAL NOT NULL DEFAULT 0,
      updated_at           TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS benefit_elections (
      year           INTEGER NOT NULL,
      employee_guid  TEXT NOT NULL,
      medical_tier   TEXT CHECK (medical_tier IN ('employee', 'two', 'children', 'family')),
      dental_tier    TEXT CHECK (dental_tier IN ('employee', 'two', 'children', 'family')),
      from_month     INTEGER NOT NULL DEFAULT 1 CHECK (from_month BETWEEN 1 AND 12),
      updated_at     TEXT NOT NULL,
      PRIMARY KEY (year, employee_guid)
    );
  `)
  const r = db.prepare(`
    INSERT OR IGNORE INTO benefit_group_plans (year, medical_name, dental_name,
      medical_employee, medical_two, medical_children, medical_family,
      dental_employee, dental_two, dental_children, dental_family,
      employee_share_pct, dependent_share_pct, monthly_fee, updated_at)
    VALUES (2027, 'Tufts Health Direct Silver 2000', 'Delta Dental Premier Family Value',
      557.27, 1114.54, 1030.95, 1588.22,
      27.34, 54.69, 98.39, 145.40,
      65, 50, 15, ?)
  `).run(new Date().toISOString())
  log(r.changes ? 'benefit_group_plans: 2027 plan seeded' : 'benefit_group_plans: 2027 plan already there')
}
