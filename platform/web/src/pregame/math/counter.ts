// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// What it costs to show a champion before the enemy laner has picked. Pure functions.
import { ROLES, type Role } from '../engine/types.ts'
import type { Row } from '../draft/types.ts'
import type { Tables } from './model.ts'
import { K } from './settings.ts'

/**
 * We assume the enemy laner answers with the best counter out of this many champions they play. An assumption, on the strict
 * side: high-rank players had 3 to 5 champions with five or more games in their role, and pros counter less hard than this.
 * In 9,911 pro games being picked first cost 1.2 times this much, give or take 0.9.
 */
export const ANSWERS = K.answers
/** Lean toward counters outside the lane, from 86,155 pro picks (their lean inside the lane was 7). */
export const LEAN = K.lean
/**
 * Champions pros rarely show first lose more when they are: 0.17 log-odds between never and always, give or take 0.14, on top
 * of the matchup numbers. Each half of 9,911 pro games was tested with the habits of the other half. Divided by the slope.
 */
const HABIT = K.blindHabit / K.slope, STEADY = K.blindSteady

/** data/pro.json, the part used here: games with a known order, and how many of them it was picked before the enemy laner. */
export interface ProFile { order?: Record<Role, number>[]; /** Games and wins as the very first pick of a draft. */ first?: Record<string, [number, number]>; rows: Record<string, { blind?: [number, number]; recent?: [number, number]; year?: [number, number] }>; games?: { recent: number }; bans?: Record<string, number> }
/** How often pros pick each role at each of the ten turns. data/pro.json counts the turns that come in twos together. */
export const roleHabits = (pro?: ProFile | null): number[][] | undefined => pro?.order && [0, 1, 1, 2, 2, 3, 4, 5, 5, 6].map((slot) => ROLES.map((r) => pro.order![slot][r]))
export interface Counter {
  /** What the enemy laner's answer costs, in log-odds, never above 0. */
  lane(row: Row, gone: Set<string>): number
  /** What picks in the other roles are likely to do. */
  other(row: Row, role: number, gone: Set<string>): number
  /** The part of `lane` that comes from pro habits. */
  habit(row: Row): number
  /** What `lane` usually is in a role, weighted by how much each champion is played. */
  usual(role: number): number
  /** Share of pro games it was picked before the enemy laner. Null: fewer than 30 games. */
  blind(row: Row): { share: number; games: number } | null
}

export function createCounter(m: Tables, pro?: ProFile | null): Counter {
  const E = (a: Row, b: Row) => m.matchup[a.index * m.n + b.index].mean
  const sorted = new Map<number, { r: Row; x: number }[]>()
  const facing = (row: Row) => {
    let list = sorted.get(row.index)
    if (!list) { list = m.byRole[ROLES.indexOf(row.role)].filter((r) => r.index !== row.index).map((r) => ({ r, x: E(row, r) })).sort((a, b) => b.x - a.x); sorted.set(row.index, list) }
    return list
  }
  const habit = (row: Row) => { const b = pro?.rows[`${row.champion}|${row.role}`]?.blind; return b ? HABIT * ((b[1] + STEADY / 2) / (b[0] + STEADY) - 0.5) : 0 }
  const none = new Set<string>(), usual = new Map<number, number>()
  const out: Counter = {
    habit,
    usual: (role) => { let x = usual.get(role); if (x === undefined) { const rows = m.byRole[role], n = rows.reduce((a, q) => a + q.games30, 0); x = rows.reduce((a, q) => a + q.games30 * out.lane(q, none), 0) / Math.max(1, n); usual.set(role, x) } return x },
    blind: (row) => { const b = pro?.rows[`${row.champion}|${row.role}`]?.blind; return b && b[0] >= 30 ? { share: b[1] / b[0], games: b[0] } : null },
    lane: (row, gone) => {
      const list = facing(row)
      let sum = 0
      for (const f of list) if (!gone.has(f.r.champion)) sum += f.r.games30
      // Easiest first: the chance that the best of five draws is this one is the step in (share so far) to the fifth.
      let so = 0, last = 0, cost = 0
      for (const f of list) { if (gone.has(f.r.champion)) continue; so += f.r.games30; const q = (so / Math.max(1, sum)) ** ANSWERS; cost += (q - last) * f.x; last = q }
      return Math.min(0, cost + habit(row))
    },
    other: (row, role, gone) => {
      let w = 0, e = 0
      for (const r of m.byRole[role]) { if (gone.has(r.champion) || r.champion === row.champion) continue; const x = E(row, r), k = r.games30 * Math.exp(-LEAN * x); w += k; e += k * x }
      return w ? e / w : 0
    },
  }
  return out
}
