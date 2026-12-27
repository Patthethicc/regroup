// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
export const ROLES = ['top', 'jungle', 'mid', 'adc', 'support'] as const
export type Role = (typeof ROLES)[number]
export const ROLE_LABEL: Record<Role, string> = { top: 'Top', jungle: 'Jungle', mid: 'Mid', adc: 'Bot', support: 'Support' }

export type LaneType = 'poke' | 'fighter' | 'burst' | 'allin' | 'tank' | 'scaling'
export type EnemyTag = 'physical' | 'magic' | 'mixed' | 'healing' | 'tank'
export type GameState = 'ahead' | 'even' | 'behind'
export type AnswerTag = 'physical' | 'magic' | 'burst' | 'attacks' | 'healing'

export interface Item { id: number; name: string; cost: number; buildCost: number; from: number[]; into: number[]; stats: Record<string, number>; text: string; tags: string[] }
export interface Rune { id: number; key: string; name: string; text: string; long: string; icon: string }
export interface RuneTree { id: number; key: string; name: string; icon: string; rows: Rune[][] }
export interface Shard { id: string; name: string; text: string }

export interface ChampionTags {
  name: string
  damage: 'physical' | 'magic' | 'mixed'
  healing: boolean   // heals so much that healing reduction is worth thinking about
  cc: boolean        // stuns, roots, knock-ups or long slows that decide fights
  burst: boolean     // can kill a squishy target in one combo
  attacks: boolean   // most damage comes from basic attacks
  tank: boolean
  engage: boolean    // can start a fight from range
  protect: boolean   // shields, heals or peels for allies
  carry: boolean     // a main damage threat if they get kills
  ranged: boolean
  lane: LaneType     // how they usually play the lane
}

export interface RunePage { keystone: string; minors: [string, string, string]; secondTree: string; seconds: [string, string]; shards: [string, string, string] }
export interface RuneOption { id: string; page: RunePage; label: string; if: string; gains: string; gives_up: string; uncertainty: string }
export interface RuneSet { options: RuneOption[] }

export interface PlanItem { id: number; name: string; qty?: number }
export interface Fits { opponents?: string[]; lane?: LaneType[]; laneDamage?: ('physical' | 'magic')[]; enemy?: EnemyTag[] }
export interface PlanOption {
  id: string
  items: PlanItem[]
  order?: PlanItem[]
  fits: Fits
  state: GameState[]
  pick_when: string
  gains: string
  gives_up: string
  builds_into?: string
  answers: AnswerTag[]
  pro_note?: string
  uncertainty: string
}
export const MOMENTS = ['start', 'firstBack', 'firstItem', 'boots', 'next', 'later'] as const
export type Moment = (typeof MOMENTS)[number]
export const MOMENT_LABEL: Record<Moment, string> = { start: 'Start', firstBack: 'First trip back', firstItem: 'First item', boots: 'Boots', next: 'Next', later: 'Later' }

export interface Plan {
  champion: string
  role: Role
  patch: string
  written: string
  checked_by_hand: boolean
  sources: string[]
  teamNotes: Partial<Record<TeamCase, string>>
  laneNotes: { types: Record<LaneType, string>; opponents: Record<string, string> }
  runes: { types: Record<LaneType, RuneSet>; opponents: Record<string, RuneSet> }
  moments: Record<Moment, PlanOption[]>
  singleChoice?: Partial<Record<Moment, string>>
  sheet: { title: string; blocks: { name: string; items: PlanItem[] }[]; runePages: { name: string; page: RunePage }[] }
}
export type TeamCase = 'onlyMagic' | 'onlyPhysical' | 'noFrontline' | 'noEngage' | 'noProtect' | 'default'

export interface MatchupNote { id: string; kind: 'matchup'; champion: string; opponent: string; games: number; patches: [string, string]; keystone: Record<string, number>; secondTree: Record<string, number>; items: Record<string, number>; link: string; read: string }
export interface TournamentNote { id: string; kind: 'tournament'; champion: string; games: number; patch: string; keystone?: Record<string, number>; slots: Partial<Record<'first' | 'second' | 'third' | 'boots', { of: number; items: Record<string, number> }>>; text: string; event: string; link: string; read: string }
export type ProNote = MatchupNote | TournamentNote

export interface OurPick { player: string | null; champion: string }
/** `theirs` holds '' for an enemy who hasn't picked yet. */
export interface Draft { id: string; name: string; created: string; side: 'blue' | 'red'; ours: Record<Role, OurPick>; theirs: Record<Role, string>; bans?: string[] }

export interface Player { id: string; name: string; short: string; roles: Partial<Record<Role, string[]>>; usual: Role; records: { champion: string; role: Role; wins: number; losses: number }[] }

export type LabelKind = 'agree' | 'split' | 'few' | 'reasoning'
export interface SourceLabel { kind: LabelKind; text: string; detail: string; link?: string; small: boolean; old: boolean }
export const LABEL_TEXT: Record<LabelKind, string> = { agree: 'Pros agree', split: 'Pros split', few: 'Few games', reasoning: 'Our reasoning' }

export interface ShownOption { option: PlanOption; when: string; name: string; cost: number; source: SourceLabel }
export interface ShownRune { option: RuneOption; name: string; when: string; source: SourceLabel }
export interface ShownPlan {
  role: Role; player: string | null; champion: string; opponent: string
  hasPlan: boolean; patch: string | null; checked: boolean
  lane: { text: string; scope: 'matchup' | 'general' | 'none'; extra: string }
  team: string
  runes: ShownRune[]
  moments: { moment: Moment; label: string; options: ShownOption[]; single?: string }[]
  fed: { champion: string; name: string; text: string; answered: boolean }[]
  notes: ProNote[]
}
