// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
import type { Role } from '../engine/types.ts'

export const SOURCE_LABEL = 'DraftGap, Emerald+ solo queue'

/** One champion in one role. Counts are whole games. `damage` is [physical, magic, true] as DraftGap gives it. */
export type PackedRow = [champion: string, role: number, wins: number, games: number, wins30: number, games30: number, damage: [number, number, number]]

/** data/draft.json. `matchup` and `synergy` hold every pair of rows (a before b), see data.ts. */
export interface DraftData {
  format: 1
  source: string
  patch: string        // 26.24
  version: string      // as the source wrote it, 16.24.1
  date: string         // when DraftGap made the current-patch file
  date30: string
  cutoff: string       // which champion-roles were left out, in words
  matches30: number    // matches behind the 30-day file, for pick rates
  rows: PackedRow[]
  matchup: string
  synergy: string
}

export interface Row { index: number; champion: string; role: Role; wins: number; games: number; wins30: number; games30: number; damage: [number, number, number] }

/** Decoded data. Pair arrays are n*n; [a*n+b] is seen from a. Games and wins are the average of both sides' records. */
export interface DraftTables {
  meta: Omit<DraftData, 'rows' | 'matchup' | 'synergy'>
  n: number
  rows: Row[]
  byChampion: Map<string, Row[]>
  matchupGames: Float32Array; matchupWins: Float32Array; readonly matchupEdge: Float32Array
  synergyGames: Float32Array; synergyWins: Float32Array; readonly synergyEdge: Float32Array
}

export interface PlayerRecord { champion: string; role: Role; wins: number; losses: number }

export interface DraftPlayer {
  playerId: string | null                       // null for a sub who is not in the roster
  name: string
  riotId?: string                               // typed in the Players window for someone outside the roster. Only shown, never looked up
  pool: string[]                                // champions for the role they are in now
  records?: PlayerRecord[]
  flex?: Partial<Record<Role, string[]>>        // all their roles, so role swaps can be tried
}

export interface EnemyPick { champion: string; role?: Role | null }

export interface DraftState {
  side: 'blue' | 'red'
  players: Record<Role, DraftPlayer>
  declared: Partial<Record<Role, string>>
  bans: string[]                                // both teams' bans together
  ourPicks: Partial<Record<Role, string>>
  theirPicks: (string | EnemyPick)[]            // in the order they were picked
  stage?: 'declare' | 'ban' | 'pick'            // left out: worked out from what is filled in
  pickOrder?: Role[]                            // which role uses our 1st to 5th turn; left out: top to support
  anyone?: Role                                 // judge our champion in this role by matchups and meta alone, whoever plays it
}

export interface DraftFormat { id: string; checked: string; source: string; declareSeconds: number; bansPerPlayer: number; banSeconds: number; pickOrder: string[]; pickSeconds: number; finalSeconds: number; enemyRolesShown: boolean }

export interface DraftModel { data: DraftTables | null; names: Record<string, string>; format: DraftFormat }

export interface MatchupView { champion: string; winRate: number; games: number }   // winRate 0-100, steadied for few games

export interface BanOption { champion: string; role: Role; reason: string; gainPoints: number; gainText: string }

export interface RoleSwap { player: string; from: Role; to: Role }

export interface PickOption {
  champion: string
  role: Role                                    // differs from the asked role when `swaps` is filled
  swaps: RoleSwap[]
  record: { wins: number; losses: number; text: string }
  score: number | null                          // draft score, 50 is even. Never a win chance
  matchups: MatchupView[]                       // against the enemies shown so far, best first
  bestMatchup: MatchupView | null
  worstMatchup: MatchupView | null
  badLane: { winRate: number; champions: string[] } | null   // early turns only
  physicalShare: number | null                  // 0-1, our team with this pick
  gives: string
  givesUp: string
  declared: boolean                             // this player declared it
  noNumbers: boolean                            // true: no draft data for this pick
}

export interface TurnSlot { index: number; code: string; side: 'blue' | 'red'; ours: boolean; number: number }
export interface CurrentTurn {
  kind: 'declare' | 'ban' | 'pick' | 'done'
  ours: boolean
  slot: TurnSlot | null
  role: Role | null                             // our role to pick, when it is our turn
  early: boolean                                // two or fewer enemies shown
  seconds: number
  question: string
}
export interface AssignedEnemy { champion: string; role: Role; sure: boolean }
