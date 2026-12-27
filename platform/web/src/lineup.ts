// Who sits where, and what the group's games say about it. Plain functions; the page keeps the state.
import names from './data/champion-names.json' with { type: 'json' }
import type { Lineups, SeatRecord, Team } from './api.ts'

/** The name people know. A champion newer than the list keeps Riot's own spelling. */
export const championName = (id: string) => (names.champions as Record<string, { name: string }>)[id]?.name ?? id
export const SEATS = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'] as const
const PLACES = ['top', 'jungle', 'mid', 'bot', 'support'] as const
export type Five = (string | null)[]

export const record = (d: Lineups, person: string | null, seat: number): SeatRecord | undefined => d.seats.find((s) => s.person === person && s.seat === seat)
/** People who play this role, most games first. */
export const candidates = (d: Lineups, seat: number) => d.seats.filter((s) => s.seat === seat).sort((a, b) => b.games - a.games)
export const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** The seating with the most experience. Each further game on a role counts for less. */
export function mostPlayed(d: Lineups, people: string[]): Five {
  let best: Five = Array(5).fill(null), most = -1
  const walk = (i: number, five: Five, sum: number) => {
    if (i === people.length) { if (sum > most) { most = sum; best = [...five] } return }
    for (let s = 0; s < 5; s++) if (!five[s]) walk(i + 1, five.with(s, people[i]!), sum + Math.log1p(record(d, people[i]!, s)?.games ?? 0))
  }
  walk(0, Array(5).fill(null) as Five, 0)
  return best
}
/** The first full team, or else the five who played together most. */
export function start(d: Lineups, teams: Team[]): Five {
  const team = teams.find((t) => PLACES.every((p) => t.places[p]))
  if (team) return PLACES.map((p) => team.places[p]!)
  const five = [...d.fives].sort((a, b) => b.games - a.games)[0]
  return five ? mostPlayed(d, five.people) : Array(5).fill(null)
}
/** Someone who already has a seat trades places. */
export function sit(five: Five, seat: number, who: string | null): Five {
  const from = who ? five.indexOf(who) : -1
  const next = five.with(seat, who)
  return from >= 0 && from !== seat ? next.with(from, five[seat] ?? null) : next
}
/** Champions that two of the five both play in their seats, three games or more each. */
export function overlap(d: Lineups, five: Five): { name: string; people: string[] }[] {
  const by = new Map<string, { name: string; people: string[] }>()
  five.forEach((who, seat) => record(d, who, seat)?.champions.filter((c) => c.games >= 3).forEach((c) => {
    const row = by.get(c.champion) ?? { name: c.champion_name, people: [] }
    row.people.push(who!); by.set(c.champion, row)
  }))
  return [...by.values()].filter((r) => r.people.length > 1)
}
/** Another seating of the same people that they have played clearly more, or null. */
export function betterSeats(d: Lineups, five: Five): Five | null {
  const people = five.filter((x) => x !== null)
  if (people.length < 5) return null
  const other = mostPlayed(d, people), games = (f: Five) => f.reduce((n, who, s) => n + (record(d, who, s)?.games ?? 0), 0)
  return games(other) >= games(five) + 5 ? other : null
}
