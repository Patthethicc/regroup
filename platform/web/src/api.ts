import type { Board } from './board.ts'
// Everything the page asks the server. The sign-in cookie goes along by itself and scripts can't read it.
export type Role = 'viewer' | 'player' | 'coach' | 'owner'
export type Position = 'top' | 'jungle' | 'mid' | 'bot' | 'support'
export interface Person { name: string; riot_id: string | null; riot_checked: boolean }
export interface Me extends Person { accounts: { id: string; riot_id: string; checked: boolean }[] }
export interface Group { id: string; name: string; role: Role }
export interface Member extends Person { id: string; role: Role; you: boolean; joined: boolean }
export interface Team { id: string; name: string; places: Partial<Record<Position, string>> }

export interface Game { id: string; won: boolean; played_at: string; minutes: number; reviewed: boolean; patch: string; kills: number; deaths: number; star: string | null; players: { position: Position; champion: string; member: string | null }[] }
export interface Games { checking: boolean; checked_at: string | null; waiting: number; confirmed: number; needed: number; streak: number; best_streak: number; riot_problem: string | null; games: Game[] }
export interface Swing { at: number; good: boolean; title: string; story: string; pro: string; before: number; after: number; from: number; to: number; snap: number; last: boolean }
export interface Stat { label: string; you: string; pro: string; usual?: string; shade: number; far?: number; at?: number; usual_at?: number | null }
export interface PlayerReview {
  position: Position; champion: string; champion_name: string; member: string | null; kills: number; deaths: number; assists: number; gold15: number | null
  good: string[]; work: { title: string; text: string; tip: string }[]; stats: Stat[]; tilt: { worst: number; from: string; to: string } | null
  /** Missing in links made before these existed. `better` is the percent of ranked players they did better than. */
  ranked?: { label: string; you: string; usual: string; better: number | null }[]; items?: { name: string; often: number | null }[]; usual_items?: string[]
}
export interface Review {
  id: string; played_at: string; patch: string; won: boolean; headline: string; seconds: number
  score: { label: string; us: number; them: number }[]; habits: { label: string; us: string; them: string }[]; firsts: { label: string; us: boolean; pro: number }[]; swap: string
  chance: number[]; swings: Swing[]; watch: number | null; players: PlayerReview[]; opponents: { position: Position; champion: string; champion_name: string }[]
  /** Places are in thousandths of the map. People are 0 to 4 for us, 5 to 9 for them. Kills: second, killer, victim, x, y. Took: second, ours, what. */
  replay: { at: (number | null)[][]; kills: [number, number, number, number | null, number | null][]; took: [number, number, string][] }
}
export interface Rate { label: string; won: number; of: number }
interface Kind { title: string; text: string; count: number; share: number; clear: boolean }
interface Setup { places: { pit: number }; took: Record<'more' | 'same' | 'fewer', { n: number; took: number | null }> }
export interface Note { id: string; text: string; minute: number | null; author: string | null; created_at: string; can_delete: boolean }
export interface Goal {
  name: string; tip: string; better: 'higher' | 'lower'; started: number; ended: number | null; played: number; of: number; now: string; target: string; level: string | null
  verdict: 'improved' | 'worse' | 'no clear change' | null; change: number | null; low: number | null; high: number | null
}
export interface Practice { needed: number; habits: { key: string; name: string; tip: string; games: number }[]; goal: Goal | null; past: Goal[] }
/** Everything after `last` is missing until there are enough games. */
export interface Trends {
  games: number; wins: number; needed: number; last: boolean[]; patch?: string
  habits?: { name: string; detail: string; verdict: string }[]; gold?: Rate[]; dragons?: Rate[]
  losses?: (Kind & { theirs: number; games: { id: string; drop: string | null }[] })[]
  leads?: { rate: Record<'us' | 'pro', { held: number; leads: number; share: number }>; starts: (Kind & { pro: number; games: { id: string; text: string }[] })[] }
  /** By seat and phase, such as "0|lane". Places are in thousandths of the map; the third number is 1 for a control ward. */
  wards?: Record<string, { total: number; at: [number, number, number][] }>
  pro_wards?: Record<string, Record<'normal' | 'control', [string, number][]>>
  tilt?: { after_win: [number, number]; after_loss: [number, number]; after_two: [number, number]; clear: boolean }
  setups?: { name: string; us: Setup; pro: Setup }[]
  deaths?: { shapes: Record<string, string>; maps: Record<string, { n: number; alone: [number, number]; marks: { area: string; name: string; us: number; pro: number }[]; most: { name: string; us: number }[] }> }
  players?: { id: string; member: string; said?: string[]; position: string; games: number; twin?: Twin | null; stats: Stat[]; work: { text: string; tip: string }[]; champions: { position: string; champion: string; champion_name: string; games: number; wins: number }[] }[]
  sessions?: { when: number; games: string[]; wins: number; habits: { label: string; count: number }[]; players: { member: string; title: string; count: number }[]; better: { label: string; now: string; usual: string }[]; watch: { id: string; swing: number; at: string; title: string; before: number; after: number }[] }[]
}

export interface PlayedGame { id: string; played_at: string; patch: string; won: boolean; reviewed: boolean; minutes: number; position: Position; champion: string; champion_name: string; kills: number; deaths: number; assists: number; cs: number; part: number }
export interface PlayerPage {
  id: string; name: string; games: number; wins: number; average: [number, number, number]; roles: [Position, number, number][]; position: Position | null; counted: number
  numbers: { label: string; all: string; lately: string | null; ranked: string | null }[]
  champions: { champion: string; champion_name: string; games: number; wins: number; average: [number, number, number]; cs: number }[]; played: PlayedGame[]
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function ask<T>(path: string, body?: object, method = 'POST'): Promise<T> {
  let answer: Response
  try {
    answer = await fetch(`/api${path}`, body && { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.")
  }
  if (answer.status === 204) return undefined as T
  const data = await answer.json().catch(() => null)
  if (!answer.ok) throw new ApiError(answer.status, typeof data?.detail === 'string' ? data.detail : 'Something went wrong. Try again.')
  return data as T
}

const id = encodeURIComponent
export const api = {
  me: () => ask<Me>('/me'),
  options: () => ask<{ discord: boolean; development: boolean }>('/auth/options'),
  developmentLogin: (name: string) => ask<{ name: string }>('/auth/development', { name }),
  logout: () => ask<void>('/auth/logout', {}),
  setRiotId: (riot_id: string) => ask<Me>('/me/riot-id', { riot_id }, 'PUT'),
  addAccount: (riot_id: string) => ask<Me>('/me/accounts', { riot_id }),
  removeAccount: (account: string) => ask<void>(`/me/accounts/${id(account)}`, {}, 'DELETE'),
  deleteMe: () => ask<void>('/me', {}, 'DELETE'),
  groups: () => ask<Group[]>('/groups'),
  createGroup: (name: string) => ask<Group>('/groups', { name }),
  members: (group: string) => ask<Member[]>(`/groups/${id(group)}/members`),
  invite: (group: string, role: Role) => ask<{ url: string; expires_at: string }>(`/groups/${id(group)}/invites`, { role }),
  teams: (group: string) => ask<Team[]>(`/groups/${id(group)}/teams`),
  createTeam: (group: string, name: string) => ask<Team>(`/groups/${id(group)}/teams`, { name }),
  renameTeam: (group: string, team: string, name: string) => ask<Team>(`/groups/${id(group)}/teams/${id(team)}`, { name }, 'PUT'),
  removeTeam: (group: string, team: string) => ask<void>(`/groups/${id(group)}/teams/${id(team)}`, {}, 'DELETE'),
  fillPlace: (group: string, team: string, position: Position, member: string | null) => ask<void>(`/groups/${id(group)}/teams/${id(team)}/places/${position}`, { member_id: member }, 'PUT'),
  games: (group: string) => ask<Games>(`/groups/${id(group)}/games`),
  review: (group: string, game: string) => ask<Review>(`/groups/${id(group)}/games/${id(game)}`),
  players: (group: string) => ask<{ id: string; name: string; position: Position; champion: string; games: number; wins: number }[]>(`/groups/${id(group)}/players`),
  player: (group: string, person: string) => ask<PlayerPage>(`/groups/${id(group)}/players/${id(person)}`),
  trends: (group: string) => ask<Trends>(`/groups/${id(group)}/trends`),
  notes: (group: string, game: string) => ask<Note[]>(`/groups/${id(group)}/games/${id(game)}/notes`),
  addNote: (group: string, game: string, text: string, minute: number | null) => ask<Note>(`/groups/${id(group)}/games/${id(game)}/notes`, { text, minute }),
  removeNote: (group: string, game: string, note: string) => ask<void>(`/groups/${id(group)}/games/${id(game)}/notes/${id(note)}`, {}, 'DELETE'),
  practice: (group: string) => ask<Practice>(`/groups/${id(group)}/practice`),
  startGoal: (group: string, habit: string) => ask<Goal>(`/groups/${id(group)}/practice`, { habit }),
  endGoal: (group: string) => ask<void>(`/groups/${id(group)}/practice`, {}, 'DELETE'),
  drafts: (group: string) => ask<DraftPage>(`/groups/${id(group)}/drafts`),
  collecting: () => ask<Collecting>('/collecting'),
  saveDraft: (group: string, name: string, board: Board) => ask<SavedDraft>(`/groups/${id(group)}/drafts`, { name, board }),
  removeDraft: (group: string, draft: string) => ask<void>(`/groups/${id(group)}/drafts/${id(draft)}`, {}, 'DELETE'),
  addFriend: (group: string, riot_id: string) => ask<void>(`/groups/${id(group)}/members`, { riot_id }),
  removeFriend: (group: string, person: string) => ask<void>(`/groups/${id(group)}/members/${id(person)}`, {}, 'DELETE'),
  suggestions: (group: string) => ask<{ riot_id: string; games: number }[]>(`/groups/${id(group)}/members/suggestions`),
  champions: (group: string) => ask<ChampionStart>(`/groups/${id(group)}/champions`),
  champion: (group: string, champion: string) => ask<ChampionPage>(`/groups/${id(group)}/champions/${id(champion)}`),
  banned: (group: string) => ask<Banned>(`/groups/${id(group)}/champions/bans`),
  help: (group: string) => ask<GameHelp>(`/groups/${id(group)}/champions/help`),
  writePlan: (group: string, champion: string, seat: number, text: string) => ask<Plan | null>(`/groups/${id(group)}/champions/${id(champion)}/plans/${seat}`, { text }, 'PUT'),
  lineups: (group: string) => ask<Lineups>(`/groups/${id(group)}/lineups`),
  solo: (group: string) => ask<Solo[]>(`/groups/${id(group)}/lineups/solo`),
  scouting: (group: string) => ask<{ patch: string; most: number; reports: ScoutReport[] }>(`/groups/${id(group)}/scouting`),
  scout: (group: string, riot_ids: string[], clash: boolean) => ask<ScoutReport>(`/groups/${id(group)}/scouting`, { riot_ids, clash, arranged: true }),
  removeReport: (group: string, report: string) => ask<void>(`/groups/${id(group)}/scouting/${id(report)}`, {}, 'DELETE'),
  shares: (group: string) => ask<Share[]>(`/groups/${id(group)}/shares`),
  share: (group: string, game: string, days: number, names: boolean) => ask<Share>(`/groups/${id(group)}/games/${id(game)}/shares`, { days, names }),
  stopSharing: (group: string, share: string) => ask<void>(`/groups/${id(group)}/shares/${id(share)}`, {}, 'DELETE'),
  shared: (token: string) => ask<Review>(`/shared/${id(token)}`),
  recaps: (group: string) => ask<Recaps>(`/groups/${id(group)}/recaps`),
  startRecaps: (group: string, url: string) => ask<Recaps>(`/groups/${id(group)}/recaps`, { url }, 'PUT'),
  stopRecaps: (group: string) => ask<void>(`/groups/${id(group)}/recaps`, {}, 'DELETE'),
  live: (group: string) => ask<LiveStart>(`/groups/${id(group)}/live`),
  findGame: (group: string) => ask<LiveTeams>(`/groups/${id(group)}/live/find`, {}),
  sheet: (group: string, theirs: string[]) => ask<Sheet[]>(`/groups/${id(group)}/live/sheet`, { theirs }),
  readyLive: (group: string, teams: LiveTeams) => ask<void>(`/groups/${id(group)}/live/ready`, teams),
  askLive: (group: string, teams: LiveTeams, question: string, before: Said[]) => ask<{ answer: string; sources?: Source[]; pictures?: Record<string, string> }>(`/groups/${id(group)}/live/ask`, { ...teams, question, before }),
  checkGames: (group: string) => ask<void>(`/groups/${id(group)}/games/check`, {}),
  accept: (token: string) => ask<Group>(`/invites/${id(token)}/accept`, {}),
}
/** A Reddit post the answer could use. */
export interface Source { title: string; url: string }
/** Seats are 0 to 4, top to support. People are member IDs. */
export interface SeatRecord { person: string; seat: number; games: number; wins: number; champions: { champion: string; champion_name: string; games: number; wins: number }[] }
export interface Together { people: string[]; games: number; wins: number; verdict?: 'better' | 'worse' | null }
interface PairNumbers { kills: number | null; close: number | null; gold: number | null }
export interface PairRoles extends PairNumbers { people: string[]; seats: number[]; games: number; wins: number; others: PairNumbers | null }
export interface Lineups { patch: string; games: number; wins: number; needed: number; needed_trio: number; seats: SeatRecord[]; pairs: Together[]; trios: Together[]; fives: Together[]; roles: PairRoles[] }
export interface Solo { person: string; seat: number | null; flex_games: number; solo_games: number; numbers: { label: string; flex: string; solo: string }[]; champions: [champion: string, games: number, wins: number, here: number][] }
export interface Scouted { riot_id: string; seat: number | null; games: number; wins: number; seats: [seat: number, games: number][]; champions: [champion: string, games: number, wins: number][]; relies_on: string[] }
export interface ScoutReport { id: string; name: string; state: 'waiting' | 'ready' | 'failed'; problem: string | null; created_at: string; expires_at: string; can_delete: boolean; result: { players: Scouted[]; together: number } | null }
export interface Share { id: string; match_id: string; names: boolean; author: string | null; expires_at: string; can_delete: boolean; url: string | null }
export interface Recaps { on: boolean; channel: string | null; problem: string | null }
export interface LiveStart { patch: string; chat: boolean; champions: [id: string, name: string][] }
/** Seats are 0 to 4, by champion. */
export interface LiveTeams { ours: string[]; theirs: string[]; me: string | null; seats?: Record<string, number>; draft?: LiveBoard; side?: 'blue' | 'red' | null }
export interface LiveBoard { side: 'blue' | 'red'; turn: 'our ban' | 'their ban' | 'our pick' | 'their pick' | 'done'; bans: string[]; ideas: { champion: string; seat: number; win: number }[]; ban_ideas: string[]; seat: number | null }
export interface Sheet { champion: string; name: string; tags: string[]; abilities: { key: string; name: string; text: string; cooldown: string | null }[]; tips: string[]; damage: [physical: number, magic: number, other: number] | null; build: { seat: number; games: number; runes: [string, number][]; items: [string, number][] } | null }
export interface Plan { champion: string; seat: number; text: string; author: string | null; changed_at: string }
export interface ChampionStart { patch: string; champions: [id: string, name: string][]; plans: Plan[] }
type Build = NonNullable<Sheet['build']>
export interface ProBuild extends Build { wins: number; by: [string, number][] }
export interface Twin { seat: number; pro: { name: string; team: string } | null; alike: string[]; watch: { champion: string; champion_name: string; pro: string; team: string; games: number }[] }
export interface ChampionPage { sheet: Sheet; builds: Build[]; pros: ProBuild[]; played: Record<string, PlayedChampion[]>; against: { games: number; wins: number } }
export interface Banned { ranked: [champion: string, percent: number][]; ours: [champion: string, games: number][]; games: number }
/** Builds are by "champion|seat", and what to work on by member ID. */
/** What people change for the enemies. Tables made before this have none of it. */
type Tuned = { magic?: number; pages?: [string[], number][]; paged?: number; into?: Record<string, [string, number, number, number]>; versus?: Record<'magic' | 'physical', [string, number, number][]> }
export type SeatBuild = Omit<Build, 'seat'> & Tuned
export interface Drawn { name: string; picture: string | null }
export interface RuneTree extends Drawn { rows: Drawn[][] }
export interface GameHelp { builds: Record<string, SeatBuild>; work: Record<string, string>; items?: Record<string, { picture: string; gold: number }>; trees?: RuneTree[] }
export interface Said { role: 'user' | 'assistant'; content: string }
export interface PlayedChampion { champion: string; role: 'top' | 'jungle' | 'mid' | 'adc' | 'support'; games: number; wins: number; last: string }
export interface SavedDraft { id: string; name: string; author: string | null; created_at: string; can_delete: boolean; board: Board }
export interface DraftPage { collected: number; needed: number; live?: string; tables: unknown; players: Record<string, PlayedChampion[]>; drafts: SavedDraft[]; china?: China | null }
/** The Chinese super server, and who each champion does best and worst against in all of China. */
export interface China { day: string; patch: string; rows: { champion: string; role: PlayedChampion['role']; win: number; picked: number; banned: number }[]; lanes: Record<string, { good: [string, number][]; bad: [string, number][] }> }
export interface Collecting { state: 'reading' | 'waiting' | 'full' | 'off' | 'stopped' | 'no_key' | 'refused' | 'down'; games: number; wanted: number; last_hour: number; last_read: string | null; regions: { region: string; games: number; wanted: number; last_hour: number; last_read: string | null }[]; china: string | null }
export const discordLogin = (invite: string | null) => `/api/auth/discord/login${invite ? `?invite=${id(invite)}` : ''}`
