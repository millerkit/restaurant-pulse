// Regular service nights: the nights Covers & Spend measures guests a night and spend per guest on
// (moved here 2026-12-10 from api/capacity/area-trends.get.ts so the month card, the Recent table and
// the weekly trend all leave out the same nights).
// - An open night = whole-restaurant covers >= MIN_COVERS_FOR_OPEN_DAY, and not a dated special night
//   (buyout, event, off-site, closed) or holiday. Buyouts are rung as big tabs (orders over 50 guests
//   aren't counted as covers), so a buyout night shows few guests and a huge spend per guest; events
//   likewise. Catering runs alongside a normal night and stays in.
// - An area is open on a regular night unless its seasonal capacity is null/0 (Outdoor Nov-Apr), the
//   weekday is in its weekly closure (closed_dows from closed_from), it never opens that weekday
//   (Chef's Counter Sundays) or the night is in area_night_exclusions. The sync writes no row for an
//   area with no guests, so on an open night a missing row is 0 covers, not a skipped night.
import type Database from 'better-sqlite3'
import { MIN_COVERS_FOR_OPEN_DAY } from './core-revenue'
import { loadPlannedNights } from './special-nights'
import { neverOpenOn } from '#shared/utils/area-hours'

export type RegularNightArea = {
  id: number, name: string,
  capacity_nov_apr: number | null, capacity_may_oct: number | null,
  closed_dows: string | null, closed_from: string | null
}
export type LeftOutNight = { date: string, kind: string, note: string | null }

const weekday = (d: string): number => new Date(`${d}T00:00:00Z`).getUTCDay()
const isSummer = (d: string) => { const m = Number(d.slice(5, 7)); return m >= 5 && m <= 10 }

export function seasonalCapacity(a: RegularNightArea, d: string): number | null {
  return isSummer(d) ? a.capacity_may_oct : a.capacity_nov_apr
}

// Dates that are never a regular night whatever their guest count: dated holidays and special nights
// other than catering (which runs alongside a normal night). Every spend per guest in the app leaves
// these out (2026-12-11): a buyout's price lands in dine-in sales while its guests mostly don't count.
export function leftOutNightDates(db: Database.Database, from: string, to: string): Set<string> {
  return new Set([...loadPlannedNights(db, from, to).values()].filter(p => p.kind !== 'catering').map(p => p.date))
}
// The same rule as a SQL condition on a `date` column, for per-area sums.
export const REGULAR_NIGHT_SQL = `date NOT IN (SELECT date FROM holiday_closures)
  AND date NOT IN (SELECT date FROM special_nights WHERE kind != 'catering')`

export function loadRegularNights(db: Database.Database, from: string, to: string) {
  const planned = loadPlannedNights(db, from, to)
  const totals = db.prepare('SELECT date, covers FROM daily_toast_metrics WHERE date BETWEEN ? AND ? ORDER BY date')
    .all(from, to) as { date: string, covers: number }[]
  const dates: string[] = []
  const leftOut: LeftOutNight[] = []
  for (const t of totals) {
    if (t.covers < MIN_COVERS_FOR_OPEN_DAY) continue
    const p = planned.get(t.date)
    if (p && p.kind !== 'catering') {
      leftOut.push({ date: t.date, kind: p.kind, note: p.note })
      continue
    }
    dates.push(t.date)
  }
  return { dates, leftOut, coversByDate: new Map(totals.map(t => [t.date, t.covers])) }
}

// Whether an area was open on a given (regular) night; see the header comment.
export function areaOpenChecker(db: Database.Database, from: string, to: string) {
  const excluded = new Set(
    (db.prepare('SELECT area_id AS areaId, date FROM area_night_exclusions WHERE date BETWEEN ? AND ?')
      .all(from, to) as { areaId: number, date: string }[]).map(r => `${r.areaId}|${r.date}`)
  )
  return (a: RegularNightArea, d: string): boolean => {
    const cap = seasonalCapacity(a, d)
    if (cap == null || cap <= 0) return false
    if (excluded.has(`${a.id}|${d}`)) return false
    if (neverOpenOn(a.name, weekday(d))) return false
    if (a.closed_dows && a.closed_from && d >= a.closed_from) {
      const closed = a.closed_dows.split(',').map(s => Number(s.trim()))
      if (closed.includes(weekday(d))) return false
    }
    return true
  }
}

// Per-area covers on each night: `${date}|${areaId}` -> covers / Toast check revenue.
export function loadAreaNights(db: Database.Database, from: string, to: string) {
  const rows = db.prepare('SELECT date, area_id AS areaId, covers, revenue FROM daily_toast_area_metrics WHERE date BETWEEN ? AND ?')
    .all(from, to) as { date: string, areaId: number, covers: number, revenue: number | null }[]
  return new Map(rows.map(r => [`${r.date}|${r.areaId}`, r]))
}
