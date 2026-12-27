// What is on the draft board and every way it can change. Plain functions; the page keeps the state and the undo list.
import championTags from './data/champions.json' with { type: 'json' }
import checks from './data/checks.json' with { type: 'json' }
import format from './data/format.json' with { type: 'json' }
import champions from './data/champion-names.json' with { type: 'json' }
import type { DraftPage, Member, Team } from './api.ts'
import type { Advisor } from './pregame/advice/types.ts'
import { createModel, currentTurn, roleShare } from './pregame/draft/suggest.ts'
import type { DraftData, DraftModel, DraftState } from './pregame/draft/types.ts'
import { ROLES, type Role } from './pregame/engine/types.ts'
import { createAdvisor } from './pregame/math/advisor.ts'

export { ROLES }
export type Seat = Role // the draft model says adc where the rest of the app says bot
export const SEAT_NAMES: Record<Seat, string> = { top: 'Top', jungle: 'Jungle', mid: 'Mid', adc: 'Bot', support: 'Support' }
export interface Enemy { champion: string; role: Seat | null }
type Five<T> = (T | null)[]
export interface Board {
  side: 'blue' | 'red'
  players: Partial<Record<Seat, string | null>>
  ours: Partial<Record<Seat, string>>
  theirs: Five<Enemy> // in the order they were picked
  bans: { ours: Five<string>; theirs: Five<string> }
  order: Seat[] // the order we picked in
}
export type Slot = { team: 'ours'; seat: Seat } | { team: 'theirs'; i: number } | { team: 'ban'; ours: boolean; i: number }

const none = () => Array(5).fill(null) as null[]
export const empty = (keep?: Board): Board => ({ side: keep?.side ?? 'blue', players: keep?.players ?? {}, ours: {}, theirs: none(), bans: { ours: none(), theirs: none() }, order: [] })
export const inSlot = (b: Board, s: Slot): string | null => (s.team === 'ours' ? b.ours[s.seat] : s.team === 'theirs' ? b.theirs[s.i]?.champion : b.bans[s.ours ? 'ours' : 'theirs'][s.i]) ?? null

export function put(b: Board, s: Slot, champion: string | null): Board {
  if (s.team === 'theirs') return { ...b, theirs: b.theirs.with(s.i, champion ? { champion, role: b.theirs[s.i]?.role ?? null } : null) }
  if (s.team === 'ban') { const k = s.ours ? 'ours' : 'theirs'; return { ...b, bans: { ...b.bans, [k]: b.bans[k].with(s.i, champion) } } }
  const ours = { ...b.ours }, order = b.order.filter((x) => x !== s.seat || champion)
  if (champion) ours[s.seat] = champion; else delete ours[s.seat]
  return { ...b, ours, order: champion && !order.includes(s.seat) ? [...order, s.seat] : order }
}
/** Two of our seats trade champions. The people stay where they are. */
export function swap(b: Board, x: Seat, y: Seat): Board {
  const ours = { ...b.ours, [x]: b.ours[y], [y]: b.ours[x] }
  for (const s of [x, y]) if (!ours[s]) delete ours[s]
  return { ...b, ours, order: b.order.map((s) => (s === x ? y : s === y ? x : s)) }
}
/** Someone who already has a seat trades places. */
export function seatPlayer(b: Board, seat: Seat, who: string | null): Board {
  const from = who && ROLES.find((s) => s !== seat && b.players[s] === who)
  return { ...b, players: { ...b.players, ...(from ? { [from]: b.players[seat] ?? null } : {}), [seat]: who } }
}
export const setEnemySeat = (b: Board, i: number, role: Seat | null): Board =>
  ({ ...b, theirs: b.theirs.map((e, k) => (!e ? e : k === i ? { ...e, role } : role && e.role === role ? { ...e, role: null } : e)) })

/** The likeliest seat for each of up to five of our champions, looked at together. */
export function seatsFor(b: Board, champions: string[], t: Tools): Seat[] {
  let best: Seat[] = [], most = -Infinity
  const walk = (i: number, seats: Seat[], sum: number) => {
    if (i === champions.length) { if (sum > most) { most = sum; best = seats } return }
    for (const x of ROLES) if (!seats.includes(x)) walk(i + 1, [...seats, x], sum + Math.log(roleShare(t.model, champions[i]!, x) + (t.plays(b.players[x], x, champions[i]!) ? 0.15 : 0) + 1e-4))
  }
  walk(0, [], 0)
  return best
}

/** Champions that can't go in this slot. Both teams may ban the same one. */
export function taken(b: Board, s: Slot): Set<string> {
  const bans = s.team !== 'ban' ? [...b.bans.ours, ...b.bans.theirs] : b.bans[s.ours ? 'ours' : 'theirs']
  const out = new Set([...bans, ...Object.values(b.ours), ...b.theirs.map((e) => e?.champion)].filter((c): c is string => !!c)), mine = inSlot(b, s)
  if (mine) out.delete(mine)
  return out
}
export const nextBan = (b: Board): Slot | null => {
  for (const ours of [true, false]) { const i = b.bans[ours ? 'ours' : 'theirs'].findIndex((x) => !x); if (i >= 0) return { team: 'ban', ours, i } }
  return null
}

/** Who sits where at the start: the first full team, or else whoever plays each role most. */
export function lineup(teams: Team[], members: Member[], played: DraftPage['players']): Board['players'] {
  const team = [...teams].sort((a, b) => Object.keys(b.places).length - Object.keys(a.places).length)[0], out: Board['players'] = {}, used = new Set<string>()
  const sit = (seat: Seat, who?: string | null) => { if (who && !used.has(who) && members.some((m) => m.id === who)) { out[seat] = who; used.add(who) } }
  for (const seat of ROLES) sit(seat, team?.places[seat === 'adc' ? 'bot' : seat])
  const times = ROLES.flatMap((seat) => Object.entries(played).map(([who, rows]) => ({ seat, who, n: rows.filter((r) => r.role === seat).reduce((x, r) => x + r.games, 0) })))
  for (const { seat, who, n } of times.sort((a, b) => b.n - a.n)) if (n && !out[seat]) sit(seat, who)
  return out
}

export interface Tools { model: DraftModel; advisor: Advisor | null; state: (b: Board) => DraftState; name: (id: string) => string; ids: string[]; plays: (who: string | null | undefined, seat: Seat, champion: string) => boolean }
export function toolsFor(page: DraftPage, members: Member[]): Tools {
  const model = createModel(page.tables as DraftData | null, champions.champions, format)
  const ids = [...new Set([...Object.keys(model.names), ...(model.data?.rows.map((r) => r.champion) ?? [])])].sort()
  const games = { format: 1 as const, updated: '', players: Object.fromEntries(Object.entries(page.players).map(([who, rows]) => [who, { complete: false, from: '', to: '', source: '', rows }])) }
  const advisor = page.tables ? createAdvisor({ draft: page.tables as DraftData, names: model.names, format, games, tags: championTags, checks: checks as never }) : null
  const state = (b: Board): DraftState => ({
    side: b.side, declared: {}, stage: 'pick', ourPicks: b.ours, pickOrder: b.order, bans: [...b.bans.ours, ...b.bans.theirs].filter((x) => x !== null), theirPicks: b.theirs.filter((x) => x !== null),
    players: Object.fromEntries(ROLES.map((s) => [s, { playerId: b.players[s] ?? null, name: members.find((m) => m.id === b.players[s])?.name ?? SEAT_NAMES[s], pool: [] }])) as unknown as DraftState['players'],
  })
  return { model, advisor, state, name: (id) => model.names[id] ?? id, ids, plays: (who, seat, c) => !!who && !!page.players[who]?.some((r) => r.role === seat && r.champion === c) }
}
/** Whose turn it is, and the pick's place in the order. */
export function turn(b: Board, t: Tools): { ours: boolean; number: number } | null {
  const now = currentTurn(t.state(b), t.model)
  return now.slot ? { ours: now.ours, number: now.slot.index + 1 } : null
}
/** The ten picks in order: whose each one is, and what was picked. */
export function sequence(b: Board): { ours: boolean; champion: string | null }[] {
  const mine = b.side === 'blue' ? 'B' : 'R', us = b.order.map((s) => b.ours[s] ?? null), them = b.theirs.flatMap((e) => (e ? [e.champion] : []))
  return format.pickOrder.map((turn) => { const ours = turn.startsWith(mine); return { ours, champion: (ours ? us : them).shift() ?? null } })
}
export const picksIn = (b: Board) => Object.keys(b.ours).length + b.theirs.filter(Boolean).length
/** Bans or picks, after the board changed. Correcting a ban in the middle of the picks doesn't jump away. */
export function phaseAfter(was: Board, now: Board, phase: Phase): Phase {
  if (now.side !== was.side) return phase // choosing a side after skipping the bans
  if (picksIn(now) !== picksIn(was)) return picksIn(now) || !nextBan(now) ? 'picks' : 'bans'
  if (!picksIn(now) && ![...now.bans.ours, ...now.bans.theirs].some(Boolean)) return 'bans'
  return nextBan(was) && !nextBan(now) ? 'picks' : phase
}
export type Phase = 'bans' | 'picks'
