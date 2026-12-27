// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// What the page asks the maths for. The page only draws these; every number comes from an Advisor.
// All functions are pure and run on every click, so one call should take under about 100 ms. No network, no clock, no randomness.
import type { DraftState } from '../draft/types.ts'
import type { Role, RunePage } from '../engine/types.ts'

/** Win figures are 0-100. low/high is the 90% range; leave both null when it can't be worked out. */
export interface Estimate {
  win: number
  low: number | null
  high: number | null
  games: number | null        // games behind it, null when it is a mix of many samples
}

/** One reason behind a number, in points of win chance against an average choice. They add up to about win - 50. */
export interface Part { kind: 'champion' | 'lane' | 'matchup' | 'team' | 'player' | 'runes' | 'items' | 'risk' | 'side'; label: string; points: number }

export interface PickAdvice {
  champion: string            // Data Dragon id, e.g. KSante
  role: Role
  player: string | null       // short name of who would play it
  estimate: Estimate | null   // null: no numbers for this champion in this role
  parts: Part[]
  inPool: boolean
  /** Our own games on it. null = we don't have this player's games, which is NOT the same as zero games. */
  own: { games: number; wins: number } | null
  /** true: one of their own, or played five times or more. */
  familiar: boolean
  why: string                 // one short plain sentence
  /** Points the lane adds or takes, beyond how strong the champions are. Left out until one of the lane's enemies has shown. Bot lane counts all four. */
  lane?: number
  /** Set when this player has hardly played it: their games on it. `estimate` and `win` are then for one of their first games, `practised` is what it would be once they know it. */
  untried?: { games: number; win: number; practised: number } | null
  /** Only in the 'meta' list, where `estimate` leaves out who plays it: the chance with our player's own record counted. */
  forUs?: number
}

/** Who should take our next pick, and with what. The person at the keyboard can swap pick order in the client. */
export interface NextPick {
  best: PickAdvice; others: PickAdvice[]; why: string
  /** `best` is always the highest figure, and `others` go down from there. Set when our turn has two picks: `second` is the highest once `best` is in (also first in `others`), and `together` our chance with both. */
  second?: PickAdvice | null
  together?: Estimate | null
}

/** A ban that is good for any team on this patch. `win` is the champion's own ranked win rate, `seen` the share of games it is in, both 0-100. */
export interface MetaBan { champion: string; role: Role; win: number; seen: number }

/** What a team looks like so far. Only the damage mix moves a figure; front line and starting fights are for information. */
export interface TeamMix { magic: number; frontLine: number; engage: number; warnings: { text: string; counts: boolean }[] }   // magic: percent of the damage of the champions shown. counts: it is in the win chance

/** share: percent of games it is banned in, by either team. */
export interface BanShare { champion: string; share: number }
/** share: percent of our last Flex games in which we banned it. points: what that ban is worth to us, null for a champion one of us plays. */
export interface UsualBan { champion: string; share: number; points: number | null }
/** `against`: the champion of ours it is hardest for. */
export interface PoolBan { role: Role; bans: { champion: string; against: string }[] }
/** data/our-bans.json: totals only. met and won: games where the enemy played it, and those we won. */
export interface OurBansFile { format: 1; games: number; from: string; to: string; recentGames: number; bans: { champion: string; games: number; recent: number; met: number; won: number }[] }

export interface BanAdvice { champion: string; role: Role; points: number | null; why: string }

export interface RuneAdvice {
  id: string
  /** win is 50 plus what this page gains into this lane opponent. Not the team's chance. Often null. */
  page: RunePage              // Data Dragon rune names, shard ids from data/shards.json
  estimate: Estimate | null
  because: string[]           // champion ids in the draft that this page answers; empty = general page
  why: string
  /** Where the figure comes from, in plain words. Null without a figure. */
  reason: string | null
  source: string              // e.g. "Challenger games, patch 26.24" or "Our reasoning"
}

/** One buy. Children are what to choose between next, best first. One child means the maths found no real alternative. */
export interface ItemNode {
  id: string
  items: number[]             // item ids bought at this step, two at most
  label: string               // "Start", "Plain boots", "First item", "Finished boots" ... The order comes from the data
  when: string                // short condition, '' when there is none
  estimate: Estimate | null   // win is 50 plus what this buy adds over the usual choice
  because: string[]
  /** On a step where finished boots and an item can swap places: how often people go this way, where that comes from, and from how many games. */
  route?: { share: number; why: string; games: number }
  /** Where the choice comes from, on every boots and item step. math: it was moved ahead of what pros build, and the text says why. */
  basis?: { from: 'pro' | 'challenger' | 'math'; text: string }
  written?: boolean           // true: written by hand, not from the maths
  children: ItemNode[]
}

export interface Advice {
  /** Our chance from the draft alone. Null without data, also as soon as one pick in either team has none (see noData). */
  team: Estimate | null
  /** Picks nobody plays often enough in that role to have win data. While there are any, show "No data" instead of a win chance. */
  noData?: { ours: boolean; champion: string; role: Role | null }[]
  next: NextPick | null       // null when our five picks are in
  bans: BanAdvice[]           // best first
  meta?: MetaBan[]            // strong and common right now, whoever is playing. Best ban first
  topBans?: BanShare[]        // what Challenger players ban most. Not a suggestion
  proBans?: BanShare[]        // the same for pros since the pro file's `since` patch. Not a suggestion
  usualBans?: UsualBan[]      // what our team keeps banning in Flex, most often lately first. Not a suggestion
  poolBans?: PoolBan[]        // per open role: the hardest champions for what that player plays
  mix?: { ours: TeamMix | null; theirs: TeamMix | null }      // null under three picks
}

/** One pick that was made, by either team. */
export interface Made { ours: boolean; champion: string; role: Role | null }
/** What our side chose beyond the champion: a RuneAdvice id, and the ItemNode ids along the followed branch. */
export type Choices = Partial<Record<Role, { rune?: string; items?: string[] }>>
/** Where the win chance stood after one choice. `change` is in points for us; null means no reliable effect. `counted: false`: a champion with no numbers in this role, left out of the figure. `noData`: that pick or one before it has no data, so don't show `after`. */
export interface Step { kind: 'side' | 'pick' | 'rune' | 'item'; ours: boolean; role: Role | null; id: string; change: number | null; after: Estimate; counted?: false; noData?: true }

export type CheckId = 'comfort' | 'role' | 'damage' | 'front' | 'control' | 'lane'
/** One thing to look at in our five. The page shows the ones that say 'warn' and keeps the rest behind a click. */
export interface Check {
  id: CheckId
  state: 'ok' | 'warn' | 'open'   // open: can't be judged yet
  role: Role | null               // whose seat it is about, null for the whole team
  text: string                    // one short sentence
  points: number | null           // win chance points for us, null when it has no tested effect
  fix: string[]                   // our champions that would solve it, best first, for open seats
}

export interface Advisor {
  /** Shown on the page: what the numbers are, from when, and how far to trust them. */
  source: { name: string; patch: string; date: string; note: string; rough: boolean }   // rough: figures not checked against real results yet
  /** `without`: leaves out who picks next, which takes the longest and isn't needed while banning. */
  overview(state: DraftState, without?: 'next'): Advice
  /** Points our side of the map adds before anyone has picked: more than 0 on red, the same below 0 on blue. */
  sideGain?(state: DraftState): number
  /** Best first. `pool`: only what this player plays. `any`: every champion with numbers in the role. */
  picks(state: DraftState, role: Role, list: PickList, limit: number): PickAdvice[]
  /** Best first, for our champion in this role against what is shown so far. Empty: nothing known. */
  runes(state: DraftState, role: Role): RuneAdvice[]
  /** The buying tree for our champion in this role. Empty: nothing known. */
  items(state: DraftState, role: Role): ItemNode[]
  /** Points of win chance our bans save us on average, before anyone has picked. */
  banGain?(state: DraftState, ours: string[]): number
  /** Who a champion does well and badly into in its own role. Null without numbers for it there. */
  lanes?(champion: string, role: Role): Lanes | null
  /** Checks on our five as they stand. Optional: without it the draft page has no checks. */
  checks?(state: DraftState): Check[]
  /** One step per pick, then per chosen rune page, then per chosen item. Cheap enough for every click. */
  /** `theirs`: every enemy whose role is known gets what we'd suggest for them too, their first rune page, or that and the first buy at each step. So the same ten champions seen from the other side give the other half of 100%. */
  track(state: DraftState, picks: Made[], choices: Choices, theirs?: 'runes' | 'runes and items'): Step[]
  /**
   * Does the slow part of one of the calls above in small steps, so the page can handle clicks in between. Run it to the end,
   * then make the call: it's quick, because the figures are remembered. Optional: without it the calls are quick anyway.
   */
  prepare?(state: DraftState, what: Slow): Iterable<void>
}
/** Points of win chance beyond how strong both champions are, the biggest first. Three each at most, fewer when no more stand out. */
export interface Lanes { good: { champion: string; points: number }[]; bad: { champion: string; points: number }[] }
export type Slow = { made: Made[] } | 'next' | { role: Role; list: PickList; limit: number }
/** pool: what this player plays. any: every champion, for this player. meta: every champion by matchups and meta alone, whoever plays it. */
export type PickList = 'pool' | 'any' | 'meta' | string[]      // or these champions, for a seat with nobody we know

/** data/reviews.json: what happened in our own past games. Win chances are 0-100, for us. */
export interface ReviewStat {
  id: string; label: string
  value: number               // this game, or the usual figure in `players`
  usual: number | null        // the player's own usual
  pro: number; sd: number     // the average pro in this role, and how far pros spread around it
  better: 'high' | 'low'
  unit?: '%'
}
export interface ReviewWork { title: string; text: string }
export interface ReviewSwing {
  minute: number; before: number; after: number; text: string
  detail?: string             // what happened, one or two sentences
  first?: boolean             // the one to watch first
  /** Where everyone was just before. x and y are 0-100, y from the top. */
  map?: { players: { champion: string; ours: boolean; x: number; y: number }[]; deaths: { ours: boolean; x: number; y: number }[] }
}
export interface ReviewGame {
  id: string; win: boolean; date: string; minutes: number; queue: 'flex' | 'solo' | 'normal'
  chance: number[] | null     // one figure per minute from minute 0
  swings: ReviewSwing[]   // minute may be a fraction: 28.4 is 28:24
  team: { player: string | null; role: Role; champion: string; kda: [number, number, number]; stats: ReviewStat[]; work: ReviewWork[]
    well?: string | null        // one short line on what went well
    lead15?: number | null }[]  // gold against the lane opponent at 15
  against: string[]
  totals?: { label: string; us: number; them: number }[]
  habits?: { label: string; us: number; them: number; pro: string | null; good: boolean | null }[]   // pro: what winning pro teams do, in words
  firsts?: { label: string; ours: boolean | null; pro: number | null }[]   // pro: % of pro teams that win after getting it
  mid?: string | null         // when our bot lane moved to mid
}
export interface ReviewPlayer { id: string; role: Role; games: number; stats: ReviewStat[]; work?: ReviewWork[] }
export interface ReviewsFile {
  format: 1; updated: string
  source: string              // one line on where the win chance and pro figures come from
  games: ReviewGame[]         // newest first
  players: ReviewPlayer[]     // empty: the page averages the games itself
}

/** data/games.json: our own past games, one row per player, champion and role. */
export interface GamesFile {
  format: 1
  updated: string             // 2026-12-23
  players: Record<string, {   // key: player id from data/roster.json
    complete: boolean         // false: we know this list has holes, so the page never says "never played"
    from: string; to: string; source: string
    rows: { champion: string; role: Role; games: number; wins: number; last: string; queue?: 'flex' | 'solo' | 'normal' }[]
    foes?: { champion: string; role: Role; games: number; wins: number; expected: number }[]   // against this champion in our own role; expected: wins the draft model and this player's usual results called for
  }>
}
