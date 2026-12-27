// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// What data/builds.json holds. scripts/build-highrank.py makes it from Challenger games, topped up with older high-rank games.
import type { Role } from '../engine/types.ts'

/** One choice and how many games it was in. Older games count for at most 25 of them. */
export interface Choice { ids: number[]; games: number }
export interface PageChoice extends Choice { runes: number[]; shards: number[]; trees: [number, number] }
export interface Builds {
  games: number                // all games behind this row
  recent: number               // of those, on the current patch
  pages: PageChoice[]; start: Choice[]; boots: Choice[]; first: Choice[]; second: Choice[]; third: Choice[]
}
/** By lane opponent and list: how much more (or less) often than usual a choice is made into them, in log shares. */
export type Pull = Record<string, Partial<Record<'pages' | 'boots' | 'first', Record<string, number>>>>
export interface BuildsFile {
  bans?: Record<string, number>       // share of Challenger games in which either team bans the champion, from scripts/build-highrank.py
  format: 2; source: string; patch: string; date: string
  games: number                // Challenger games on the current patch
  older: string                // where the rest comes from
  /** Items that give magic resist and no armor (mr), or armor and no magic resist (armor). */
  guards: Record<string, 'mr' | 'armor'>
  /** `edge`: how much better the champion does in high-rank games than the draft data says, steadied, in log-odds. */
  best?: Record<string, { games: number; won?: number; edge: number }>       // `games` and `won`: this patch only, for show
  pull?: Partial<Record<Role, Pull>>
  rows: Record<string, Builds>
}
export const buildsKey = (champion: string, role: Role | string) => `${champion}|${role}`
