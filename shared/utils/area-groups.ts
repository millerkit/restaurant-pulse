// How seating areas are reported on Covers & Spend (Kit, 2026-12-10): Bar and Salon are one group,
// "Bar & Salon"; every other area stands alone. Matched by area name (ids differ between environments;
// names are stored lowercase). Reporting only: the forecast keeps every area separate.
const COMBINED: { match: RegExp, key: string, label: string }[] = [
  { match: /^(bar|salon)$/i, key: 'bar-salon', label: 'Bar & Salon' }
]

export type AreaGroup = { key: string, label: string }

export function areaGroupOf(areaName: string): AreaGroup {
  const name = areaName.trim()
  const hit = COMBINED.find(c => c.match.test(name))
  if (hit) return { key: hit.key, label: hit.label }
  return { key: name.toLowerCase(), label: name.replace(/\b\w/g, c => c.toUpperCase()) }
}

// Groups in the order their first member appears.
export function groupAreas<T extends { name: string }>(areas: T[]): (AreaGroup & { members: T[] })[] {
  const out = new Map<string, AreaGroup & { members: T[] }>()
  for (const a of areas) {
    const g = areaGroupOf(a.name)
    const entry = out.get(g.key) ?? { ...g, members: [] }
    entry.members.push(a)
    out.set(g.key, entry)
  }
  return [...out.values()]
}
