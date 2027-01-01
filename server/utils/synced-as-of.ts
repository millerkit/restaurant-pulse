import type Database from 'better-sqlite3'

// The day a results route reports through: the last synced QuickBooks day, or for a finished year (?year=)
// its December 31. `year` left out keeps the last synced day. A year with nothing synced yet (the first
// morning of January) returns null, so the page says so instead of showing last December as this year.
export function syncedAsOf(db: Database.Database, requested: unknown): string | null {
  const { date } = db.prepare('SELECT MAX(date) AS date FROM daily_line_items').get() as { date: string | null }
  if (!date) return null
  const year = Number(requested)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return date
  const syncedYear = Number(date.slice(0, 4))
  if (year > syncedYear) return null
  return year < syncedYear ? `${year}-12-31` : date
}
