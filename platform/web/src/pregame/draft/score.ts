// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// The draft score, as written in docs/prompt.md under DRAFT TAB. Pure functions.
import type { Role } from '../engine/types.ts'
import type { DraftTables, Row } from './types.ts'

export const K = 1000          // games of "expected result" mixed into every record
export const COMFORT_K = 50    // the same for a player's own record; a starting value

const clamp = (p: number) => Math.min(0.9999, Math.max(0.0001, p))   // a 0% or 100% record would be infinite
export const L = (p: number) => { const q = clamp(p); return Math.log(q / (1 - q)) }
export const s = (x: number) => 1 / (1 + Math.exp(-x))

export const winRate30 = (r: { wins30: number; games30: number }) => (r.games30 ? r.wins30 / r.games30 : 0.5)

/** 1. Champion: the patch record, steadied by the 30-day win rate. */
export const championChance = (wins: number, games: number, wr30: number) => (wins + K * wr30) / (games + K)
export const rowChance = (r: Row) => championChance(r.wins, r.games, winRate30(r))
/** 2. Matchup: how much better A does into B than their win rates suggest. */
export function matchupEdge(wins: number, games: number, wrA: number, wrB: number) { const e = L(wrA) - L(wrB); return L((wins + K * s(e)) / (games + K)) - e }
/** 3. Synergy: the same for two champions on one team. */
export function synergyEdge(wins: number, games: number, wrA: number, wrB: number) { const e = L(wrA) + L(wrB); return L((wins + K * s(e)) / (games + K)) - e }
/** 4. Comfort: the player's record against what the champion usually does. */
export const comfort = (wins: number, losses: number, chance: number) => L((wins + COMFORT_K * chance) / (wins + losses + COMFORT_K)) - L(chance)

export interface AllyIn { champion: string; role: Role; wins?: number; losses?: number }
export interface EnemyIn { champion: string; role?: Role | null }
export interface Weighted { row: Row; weight: number }

/** 6. Hidden roles: each enemy spread over roles by how often it is played there. A role you set is certain and closed to the others. */
export function enemyWeights(t: DraftTables, enemies: EnemyIn[]): Weighted[][] {
  const taken = new Set(enemies.map((e) => e.role).filter(Boolean))
  return enemies.map((e) => {
    const all = t.byChampion.get(e.champion) ?? []
    if (e.role) return all.filter((r) => r.role === e.role).map((row) => ({ row, weight: 1 }))
    const open = all.filter((r) => !taken.has(r.role))
    const rows = open.length ? open : all
    const total = rows.reduce((x, r) => x + r.games30, 0)
    return rows.map((row) => ({ row, weight: total ? row.games30 / total : 1 / rows.length }))
  })
}

export const matchupInto = (t: DraftTables, a: Row, enemy: Weighted[]) => enemy.reduce((x, e) => x + e.weight * t.matchupEdge[a.index * t.n + e.row.index], 0)
export const synergyWith = (t: DraftTables, a: Row, b: Row) => t.synergyEdge[a.index * t.n + b.index]

export interface ScoreParts { champion: number; synergy: number; comfort: number; matchup: number; enemyChampion: number; enemySynergy: number; total: number; score: number; missing: string[] }

/** 5. Total. `score` is s(total)*100: a draft score, never a win probability. */
export function scoreDraft(t: DraftTables, allies: AllyIn[], enemies: EnemyIn[]): ScoreParts {
  const p: ScoreParts = { champion: 0, synergy: 0, comfort: 0, matchup: 0, enemyChampion: 0, enemySynergy: 0, total: 0, score: 50, missing: [] }
  const rows: Row[] = []
  for (const a of allies) {
    const row = t.byChampion.get(a.champion)?.find((r) => r.role === a.role)
    if (!row) { p.missing.push(a.champion); continue }
    const chance = rowChance(row)
    p.champion += L(chance)
    p.comfort += comfort(a.wins ?? 0, a.losses ?? 0, chance)
    for (const other of rows) p.synergy += synergyWith(t, row, other)
    rows.push(row)
  }
  const theirs = enemyWeights(t, enemies)
  theirs.forEach((w, i) => {
    if (!w.length) p.missing.push(enemies[i].champion)
    for (const e of w) p.enemyChampion += e.weight * L(rowChance(e.row))
    for (const row of rows) p.matchup += matchupInto(t, row, w)
    for (let j = 0; j < i; j++) {
      let sum = 0, weight = 0   // two enemies cannot share a role, so those cases are left out
      for (const a of w) for (const b of theirs[j]) if (a.row.role !== b.row.role) { const q = a.weight * b.weight; sum += q * synergyWith(t, a.row, b.row); weight += q }
      if (weight) p.enemySynergy += sum / weight
    }
  })
  p.total = p.champion + p.synergy + p.comfort - p.enemyChampion - p.enemySynergy + p.matchup
  p.score = s(p.total) * 100
  return p
}

/** Physical part of the damage these picks usually deal together, 0 to 1. True damage counts in the total. */
export function physicalShare(t: DraftTables, picks: { champion: string; role: Role }[]): number | null {
  let physical = 0, all = 0
  for (const k of picks) {
    const row = t.byChampion.get(k.champion)?.find((r) => r.role === k.role)
    if (row) { physical += row.damage[0]; all += row.damage[0] + row.damage[1] + row.damage[2] }
  }
  return all ? physical / all : null
}
