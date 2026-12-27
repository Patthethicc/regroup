// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// The Advisor the page draws. Numbers come from model.ts (one pick) and plan.ts (order of picks).
import type { Advice, Advisor, BanAdvice, BanShare, Choices, Estimate, GamesFile, ItemNode, Made, MetaBan, NextPick, OurBansFile, Part, PickAdvice, PickList, PoolBan, RuneAdvice, Lanes, Slow, Step, TeamMix, UsualBan } from '../advice/types.ts'
import { decodeDraft, findRow } from '../draft/data.ts'
import type { DraftData, DraftFormat, DraftState, Row } from '../draft/types.ts'
import { ROLES, ROLE_LABEL, type Role, type RuneTree } from '../engine/types.ts'
import { buildTables, enemyRoles, into, lopsided, playerPart, practice, sig, total, type Ally, type Num, type Own, type Spread } from './model.ts'
import { createBuilds, type OrderFile, type ProItemsFile } from './builds.ts'
import type { BuildsFile } from './builds-reduce.ts'
import { createChecks, type ChecksFile } from './checks.ts'
import { createCounter, roleHabits, type ProFile } from './counter.ts'
import { planPicks, type Option, type PlanResult } from './plan.ts'
import { errorOf, K, TESTED } from './settings.ts'

export interface MathInput {
  draft: DraftData
  names: Record<string, string>
  format: Pick<DraftFormat, 'pickOrder'>
  games?: GamesFile | null
  ourBans?: OurBansFile | null     // data/our-bans.json: what we ban in Flex
  builds?: BuildsFile | null       // data/builds.json
  pro?: ProFile | null             // data/pro.json: how often pros show a champion before the enemy laner
  proEdge?: { edge: Record<string, number> } | null        // data/pro-edge.json
  order?: OrderFile | null         // data/order.json: boots first or item first
  proItems?: ProItemsFile | null   // data/pro-items.json: what pros buy, by slot
  tags?: Record<string, { tank: boolean; engage: boolean }>   // data/champions.json, for the front line and engage notes
  checks?: ChecksFile | null       // data/checks.json: control counts and Riot's tank tags
  trees?: RuneTree[]               // data/generated/runes.json
  slope?: number                   // overrides SLOPE
  proficiency?: boolean            // overrides the setting: does a player's own record on a champion count?
  /** The enemy is a pro team on stage: bans go by what pros pick and ban, not by what ranked players pick. Never for our Flex games. */
  stage?: boolean
}
/**
 * How much of the model's opinion to believe, fitted on 75,855 ranked games it had never seen (EU West solo queue, mostly
 * Master and up, patches 26.13 to 26.18): 0.86, give or take 0.05, for matchups and pairs. Champion strength counts for
 * less, see model.ts.
 */
export const SLOPE = K.slope
/**
 * A lower figure goes first only if the drafts played out put it this many points ahead. In 800 simulated drafts against
 * an enemy laner who counters, planning beat always taking the highest figure by about 1.0 point, give or take 0.35. If
 * they never counter, it was about 0.55 points worse, give or take 0.35 (scripts/check-order.ts).
 */
/** Left out of the any-champion list below this share of the role: those games are mostly a few specialists. */
const MIN_SEEN = K.minSeen
/** Counters shown on the page: played at least this often in the role, and at least this many points from even. */
const COUNTER_SEEN = K.counterSeen, COUNTER_GAP = K.counterGap
/** Fewer games than this say too little about which champions a player has practised. */
const ENOUGH_GAMES = K.enoughGames
/** Pros show it before the enemy laner in less than this share of its games: better kept for later. The usual is half. */
const RARELY = K.rarelyBlind
/** Below this many games a champion never leads a player's list or gets named as the pick, unless they have nothing else. Practice costs 1.3 points or more there. */
const BARELY = K.barely
/** Magic share of the damage outside this range lost games in testing. */
const MIX = K.damageRange
/** Figures this close, in points, count as level: practice settles them, then what pros pick. The model can't call a gap this small. */
/** On stage, what a ban is worth beyond the numbers: a pick teams prepared, in log-odds. Set on how pros ban, not on winning. */
const PREPARED = K.stageBan
/** Our games outside Flex count for this much of a Flex game when a ban is weighed against what we play. */
const OTHER_QUEUES = K.otherQueues
/** Points a ban gains if Challenger players or pros ban it in BANNED_A_LOT of their games. Only settles near ties: a bigger say made the list worse in our own Flex games. */
const STRONG_SAY = K.strongSay, BANNED_A_LOT = K.bannedALot
/** Worth saying from this share of their games. */
const OFTEN_BANNED = K.oftenBanned
/**
 * How many points a player's results against one champion may really differ from what the draft says. An assumption: in 758
 * of our own games a bad record against a champion did not carry over to later games, and the most that fits those games is
 * about 10 points. So 2 wins in 8 counts as 0.7 points, and only when that champion shows up in their role.
 */
const STRUGGLE = K.struggle, STEADY = 0.25 / (STRUGGLE / 100) ** 2
/** Records under this many games are left out. One is worth saying when it's also this many wins short of what was expected. */
const FEWEST = K.struggleLeast, SHORT = 1
/**
 * A pick with no numbers in its role isn't counted, but it widens the range. Champions with under a twentieth of their games
 * in a role miss 50% by 3.8 points there (168 of them, 47.7% on average), and these are rarer still.
 */
const NO_NUMBERS_VAR = (K.noNumbers / 25 / SLOPE) ** 2
/** What our side of the map is worth, whoever is picked. The same for every pick, so it never changes their order. */
const sideOf = (st: Pick<DraftState, 'side'>): Num => ({ mean: (st.side === 'red' ? 1 : -1) * K.redSide / SLOPE, var: (errorOf('redSide') / SLOPE) ** 2 })
/** 90% range. */
const Z = 1.645
const points = (x: number) => Math.round(x * 10) / 10
export const estimate = (n: Num, slope: number, games: number | null = null): Estimate => {
  const x = n.mean * slope, sd = Math.sqrt(n.var) * slope
  return { win: points(100 * sig(x)), low: points(100 * sig(x - Z * sd)), high: points(100 * sig(x + Z * sd)), games }
}
const whose = (n: string) => (/s$/i.test(n) ? `${n}'` : `${n}'s`)
const listed = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`)

export function createAdvisor(input: MathInput): Advisor {
  const t = decodeDraft(input.draft), m = buildTables(t, input.builds?.best, input.proEdge?.edge), slope = input.slope ?? SLOPE, proficiency = input.proficiency ?? K.proficiency > 0, counter = createCounter(m, input.pro)
  const builds = input.builds && input.trees ? createBuilds(input.builds, input.trees, input.names, input.order, input.proItems) : null
  /** Locked, or else what they said they want to play, so runes can be set up early. */
  const playing = (st: DraftState, role: Role) => st.ourPicks[role] ?? st.declared[role]
  const name = (id: string) => input.names[id] ?? id
  const history = input.games?.players ?? {}

  const ownOf = (st: DraftState, role: Role, champion: string): Own | null => {
    const p = st.players[role], h = p.playerId ? history[p.playerId] : undefined
    if (h) {
      const rows = h.rows.filter((r) => r.champion === champion && r.role === role)
      if (rows.length || h.complete) return { games: rows.reduce((x, r) => x + r.games, 0), wins: rows.reduce((x, r) => x + r.wins, 0) }
    }
    const r = p.records?.find((x) => x.champion === champion && x.role === role)
    return r ? { games: r.wins + r.losses, wins: r.wins } : null      // null: we don't know
  }
  const overall = (st: DraftState, role: Role): Own | null => {
    const p = st.players[role], h = p.playerId ? history[p.playerId] : undefined
    const rows = h?.rows ?? p.records?.map((r) => ({ games: r.wins + r.losses, wins: r.wins }))
    return rows?.length ? { games: rows.reduce((x, r) => x + r.games, 0), wins: rows.reduce((x, r) => x + r.wins, 0) } : null
  }
  /** What this player really plays: the roster list, plus anything their games show five or more times. */
  const poolOf = (st: DraftState, role: Role): string[] => {
    const p = st.players[role], h = p.playerId ? history[p.playerId] : undefined
    const count = new Map<string, number>()
    for (const r of h?.rows ?? []) if (r.role === role) count.set(r.champion, (count.get(r.champion) ?? 0) + r.games)
    return [...new Set([...p.pool, ...[...count].filter(([, g]) => g >= 5).map(([c]) => c)])]
  }
  const foesOf = (st: DraftState) => enemyRoles(m, st.theirPicks.map((e) => (typeof e === 'string' ? { champion: e } : e)).filter((e) => e.champion))
  const ally = (st: DraftState, role: Role, champion: string, taken = false): Ally | null => {
    const row = findRow(t, champion, role)
    if (!row) return null
    if (!proficiency || st.anyone === role) return { row, player: playerPart(null, null, 0) }
    const own = ownOf(st, role, champion), all = overall(st, role), part = playerPart(own, all, m.base[row.index].mean)
    // Someone's own champions carry what practice is worth, and so does anything they have really picked (`taken`).
    // Other suggestions are judged as if the player knew them, and marked so.
    const counts = (all?.games ?? 0) >= ENOUGH_GAMES && (taken || poolOf(st, role).includes(champion))
    // Without a record we don't know how much they've played it, so practice stays out.
    return { row, player: counts && own ? { mean: part.mean + practice(own.games) / (25 * slope), var: part.var } : part }
  }
  const lockedOf = (st: DraftState, except?: Role) => ROLES.flatMap((r) => { const c = r === except ? undefined : st.ourPicks[r]; const a = c ? ally(st, r, c, true) : null; return a ? [a] : [] })
  const goneOf = (st: DraftState, except?: Role) => new Set([...st.bans, ...st.theirPicks.map((e) => (typeof e === 'string' ? e : e.champion)), ...ROLES.filter((r) => r !== except).flatMap((r) => st.ourPicks[r] ?? [])])

  /**
   * The draft so far, plus what the picks still to come are likely to do: their laner answers each champion we have shown with
   * a good counter, and we answer theirs with the best we have. All zero once all ten are in.
   */
  const cache = new Map<string, number>()
  const laneOf = (a: Ally, gone: Set<string>, key: string) => { const k = `${a.row.index}|${key}`; let x = cache.get(k); if (x === undefined) { x = counter.lane(a.row, gone); if (cache.size > 6000) cache.clear(); cache.set(k, x) } return x }
  const otherOf = (a: Ally, role: number, gone: Set<string>, key: string) => { const k = `${a.row.index}|${role}|${key}`; let x = cache.get(k); if (x === undefined) { x = counter.other(a.row, role, gone); if (cache.size > 6000) cache.clear(); cache.set(k, x) } return x }
  /** Chance that each enemy role is still to be picked. */
  const hidden = (foes: Spread[]) => ROLES.map((role) => (foes.length >= 5 ? 0 : 1 - Math.min(1, foes.reduce((x, f) => x + f.rows.reduce((y, r) => y + (r.row.role === role ? r.weight : 0), f.role === role ? 1 : 0), 0))))
  /** What the enemy's coming picks cost one of our champions. */
  const exposed = (a: Ally, foes: Spread[], gone: Set<string>, key = [...gone].sort().join()) => {
    const open = hidden(foes)
    let lane = 0, other = 0
    ROLES.forEach((role, i) => { if (open[i] < 1e-6) return; if (role === a.row.role) lane += open[i] * laneOf(a, gone, key); else other += open[i] * otherOf(a, i, gone, key) })
    return { lane, other }
  }
  /** The turns still to come, true for ours, whoever is up now. */
  const turnsOf = (st: DraftState): boolean[] => {
    let a = ROLES.filter((r) => st.ourPicks[r]).length, b = st.theirPicks.length
    const mine = st.side === 'blue' ? 'B' : 'R'
    return input.format.pickOrder.map((c) => c.startsWith(mine)).filter((ours) => (ours ? a-- <= 0 : b-- <= 0))
  }
  const optionOf = (a: Ally): Option => ({ role: ROLES.indexOf(a.row.role), row: a.row, player: a.player.mean })
  /** A quick order for the champions of one role by what is shown so far, before anything is played out. */
  const rated = (st: DraftState, role: Role, ids: string[]): { champion: string; o: Option; v: number }[] => {
    const us = lockedOf(st, role), foes = foesOf(st), gone = goneOf(st, role), key = [...gone].sort().join(), open = hidden(foes)[ROLES.indexOf(role)]
    const mix = us.map((x) => ({ row: x.row, weight: 1 })), plain = lopsided(m, mix)
    return ids.filter((c) => !gone.has(c)).flatMap((champion) => {
      const a = ally(st, role, champion, true)
      return a ? [{ champion, o: optionOf(a), v: m.base[a.row.index].mean + a.player.mean + foes.reduce((x, f) => x + into(m, a.row, f).mean, 0) + us.reduce((x, q) => x + m.pair[a.row.index * m.n + q.row.index].mean, 0) + open * laneOf(a, gone, key) + lopsided(m, [...mix, { row: a.row, weight: 1 }]) - plain }] : []
    }).sort((x, y) => y.v - x.v)
  }
  const seenIn = (role: Role) => m.byRole[ROLES.indexOf(role)].filter((r) => m.popular[r.index] >= MIN_SEEN).map((r) => r.champion)
  /** What each role that hasn't picked can still take, best first. A player whose champions are gone, or whom we don't know, takes the best of the rest. */
  const optionsOf = (st: DraftState): Option[][] => ROLES.map((role) => {
    if (st.ourPicks[role]) return []
    const own = rated(st, role, poolOf(st, role))
    return (own.length ? own : rated(st, role, seenIn(role)).slice(0, 8)).map((x) => x.o)
  })
  const habits = roleHabits(input.pro), planned = new Map<string, number>()
  const keyOf = (st: DraftState) => JSON.stringify([st.side, st.anyone, st.ourPicks, st.theirPicks, [...st.bans].sort(), ROLES.map((r) => [st.players[r].playerId, st.players[r].pool])])
  /** Our log-odds at the end of the draft: the rest of it played out many times, with us taking the best we have at each turn. */
  const played = (st: DraftState): number => {
    const key = keyOf(st), had = planned.get(key)
    if (had !== undefined) return had
    const order = turnsOf(st), us = lockedOf(st), foes = foesOf(st), gone = goneOf(st), sum = total(m, us, foes)
    let x = sum.all.mean
    if (order.length) {
      const pools = optionsOf(st), unseen = hidden(foes), tops = pools.flatMap((p) => p.slice(0, order[1] ? 1 : 3))
      const pairs = tops.flatMap((a, i) => tops.slice(i + 1).filter((b) => b.row.champion !== a.row.champion).map((b) => [a, b]))
      const first = !order[0] || !tops.length ? [[]] : order[1] && pairs.length ? pairs : tops.map((o) => [o])
      x += planPicks({ m, counter, habits, ours: us.map(optionOf), pools, theirs: foes, gone, order, first })[0].value - sum.balance.mean
        + us.reduce((y, a) => y + unseen[ROLES.indexOf(a.row.role)] * Math.min(0, counter.habit(a.row)), 0)
    }
    if (planned.size > 4000) planned.clear()
    planned.set(key, x)
    return x
  }
  /**
   * The chance the page shows everywhere: how the draft is likely to end up, less what our seats that are still open would be
   * expected to bring anyway, plus the side we play on. So it starts at 50% and the side, ends at the figure for the ten champions, and at any one turn the choice
   * that leaves us best at the end has the highest figure.
   */
  const outlook = (st: DraftState): Num => {
    const us = lockedOf(st), foes = foesOf(st), open = ROLES.filter((r) => !st.ourPicks[r]).length
    const side = sideOf(st), blank = ROLES.filter((r) => st.ourPicks[r] && !us.some((a) => a.row.role === r)).length + foes.filter((f) => !f.rows.length).length
    return { mean: side.mean + played(st) - (open ? (open / ROLES.length) * played({ ...st, anyone: undefined, ourPicks: {}, theirPicks: [] }) : 0), var: side.var + total(m, us, foes).all.var + blank * NO_NUMBERS_VAR }
  }

  const advise = (st: DraftState, role: Role, champion: string, pool: Set<string>): PickAdvice => {
    const own = st.anyone === role ? null : ownOf(st, role, champion), inPool = pool.has(champion), a = ally(st, role, champion, true)
    const who = st.players[role].name
    if (!a) return { champion, role, player: who, estimate: null, parts: [], inPool, familiar: inPool, own, why: 'There are no numbers for this champion in this role.' }
    const foes = foesOf(st), others = lockedOf(st, role)
    const gone = goneOf(st, role)
    const mix = (us: Ally[]) => lopsided(m, us.map((x) => ({ row: x.row, weight: 1 })))
    const balance = mix([...others, a]) - mix(others)
    const after = outlook({ ...st, ourPicks: { ...st.ourPicks, [role]: champion } }), { lane, other } = exposed(a, foes, gone), risk = lane + other
    const base = m.base[a.row.index].mean
    const fights = foes.map((f) => ({ f, x: into(m, a.row, f).mean })), fight = fights.reduce((x, y) => x + y.x, 0)
    const pairs = others.map((o) => ({ o, x: m.pair[a.row.index * m.n + o.row.index].mean })), pair = pairs.reduce((x, y) => x + y.x, 0)
    // Bot and support share a lane, so theirs is both enemies and how well our two go together.
    const beside: readonly Role[] = role === 'adc' || role === 'support' ? ['adc', 'support'] : [role]
    const near = (f: Spread) => f.rows.filter((r) => beside.includes(r.row.role)), chance = (f: Spread) => near(f).reduce((x, r) => x + r.weight, 0)
    const inLane = fights.filter(({ f }) => chance(f) >= 0.5), away = fights.filter((x) => !inLane.includes(x)), afar = away.reduce((x, y) => x + y.x, 0)
    const partner = inLane.length ? pairs.find((p) => beside.includes(p.o.row.role)) : undefined
    // An enemy whose role isn't set counts here as if it is in this lane. What that leaves out goes with the rest of the draft.
    const laning = inLane.reduce((x, { f }) => x + into(m, a.row, { ...f, rows: near(f).map((r) => ({ ...r, weight: r.weight / chance(f) })) }).mean, partner?.x ?? 0)
    const all = after, side = sideOf(st).mean, rest = all.mean - side - base - laning - afar - a.player.mean - risk - balance
    const blind = counter.blind(a.row)
    const familiar = inPool || (own?.games ?? 0) >= 5
    const est = estimate(all, slope, foes.length ? null : a.row.games30)
    const scale = Math.abs(all.mean) > 1e-6 ? (100 * sig(all.mean * slope) - 50) / all.mean : 25 * slope
    const pt = (x: number) => points(x * scale)
    const part = (kind: Part['kind'], label: string, x: number): Part[] => (Math.abs(pt(x)) >= 0.1 ? [{ kind, label, points: pt(x) }] : [])
    const best = [...fights].sort((x, y) => y.x - x.x), good = best[0], bad = best.at(-1)
    const parts = [
      ...part('champion', `${name(champion)} right now`, base),
      ...(inLane.length ? [{ kind: 'lane' as const, label: `Lane into ${listed(inLane.map(({ f }) => name(f.champion)))}${partner ? `, with ${name(partner.o.row.champion)}` : ''}`, points: pt(laning) }] : []),
      ...part('matchup', `Into ${listed(away.map(({ f }) => name(f.champion)))}`, afar),
      ...part('player', own ? `${who}'s ${own.games} game${own.games === 1 ? '' : 's'} on it` : `${who}'s record`, a.player.mean),
      ...part('risk', 'If they answer with a good counter', risk),
      ...part('side', `Playing on ${st.side}`, side),
      ...part('team', 'Our damage mix', balance),
      ...part('team', pairs.length || foes.length ? 'The rest of the draft, played out' : 'The team', rest),
    ]
    const also = (list: typeof fights, sign: number) => { const q = list.filter((f) => sign * f.x > 0.02).sort((x, y) => sign * (y.x - x.x))[1]; return q ? ` and ${name(q.f.champion)}` : '' }
    const say: { x: number; text: string }[] = [
      ...(Math.abs(base) > 0.03 ? [{ x: Math.abs(base), text: base > 0 ? 'Winning more than most right now.' : 'Winning less than most right now.' }] : []),
      ...(good && good.x > 0.02 && fight > 0 ? [{ x: good.x, text: `Good into ${name(good.f.champion)}${also(fights, 1)}.` }] : []),
      ...(bad && bad.x < -0.02 && fight < 0 ? [{ x: -bad.x, text: `Bad into ${name(bad.f.champion)}${also(fights, -1)}.` }] : []),
      ...(a.player.mean < -0.04 && (own?.games ?? 0) < 3 ? [{ x: -a.player.mean, text: `Few games on it (${own?.games ?? 0}).` }] : []),
      ...(own && own.games >= 5 && a.player.mean > 0.02 ? [{ x: a.player.mean, text: `${who} has won ${own.wins} of ${own.games} on it.` }] : []),
      ...pairs.filter((p) => Math.abs(p.x) > 0.03).map((p) => ({ x: Math.abs(p.x), text: `${p.x > 0 ? 'Works well' : 'Works less well'} with ${name(p.o.row.champion)}.` })),
      ...(lane < -0.04 && blind && blind.share < RARELY ? [{ x: 1, text: `Pick late: pros pick it before the enemy laner in only ${Math.round(100 * blind.share)}% of games.` }]
        : lane < -0.04 && lane < counter.usual(ROLES.indexOf(role)) - 0.015 ? [{ x: -lane, text: 'Easy to counter, so pick late.' }] : []),
      ...(others.length >= 2 && balance < -0.02 ? [{ x: -balance + 0.05, text: shareOf([...others, a]) > 0.5 ? 'Leaves us short of physical damage.' : 'Leaves us short of magic damage.' }] : []),
      ...(m.second[a.row.index] && !inPool ? [{ x: 0.045, text: 'Usually played in another role.' }] : []),
    ].sort((p, q) => q.x - p.x)
    // The figure is for this player as they are. For a champion they've hardly played it is what one of their first games is
    // worth, and `practised` is what it would be once they know it.
    const untried = proficiency && (overall(st, role)?.games ?? 0) >= ENOUGH_GAMES && own && own.games < BARELY
      ? { games: own.games, win: est.win, practised: estimate({ mean: all.mean - practice(own.games) / (25 * slope), var: 0 }, slope).win } : null
    return { champion, role, player: who, estimate: est, parts, inPool, familiar, own, untried, ...(inLane.length ? { lane: pt(laning) } : {}), why: say.slice(0, 2).map((s) => s.text).join(' ') }
  }

  /** Our own tank tag or Riot's, for the mix and the front line check alike. */
  const tanks = new Set(input.checks?.tank), tank = (c: string) => tanks.has(c) || !!input.tags?.[c]?.tank

  /** Magic share of the damage of these champions. */
  const shareOf = (us: { row: { damage: [number, number, number] } }[]) => us.reduce((x, a) => x + a.row.damage[1], 0) / Math.max(1e-9, us.reduce((x, a) => x + a.row.damage[0] + a.row.damage[1] + a.row.damage[2], 0))
  const mixOf = (champions: string[], share: number): TeamMix | null => {
    if (champions.length < 3) return null
    const frontLine = champions.filter(tank).length, engage = champions.filter((c) => input.tags?.[c]?.engage).length
    const warnings = [
      ...(share > MIX[1] ? [{ text: 'Mostly magic damage', counts: true }] : share < MIX[0] ? [{ text: 'Mostly physical damage', counts: true }] : []),
      ...(input.tags && champions.length >= 4 && !frontLine ? [{ text: 'No front line', counts: false }] : []),
      ...(input.tags && champions.length >= 4 && !engage ? [{ text: 'No one to start fights', counts: false }] : []),
    ]
    return { magic: Math.round(100 * share), frontLine, engage, warnings }
  }

  /** Pro picks of it in this role: the last weeks count ten times the rest of the year. */
  const onStage = (champion: string, role: Role) => { const x = input.pro?.rows[`${champion}|${role}`]; return 10 * (x?.recent?.[0] ?? 0) + (x?.year?.[0] ?? 0) }

  /** Real enough to suggest as the very first pick of a draft: pros opened with it often, and Challenger players play it on this patch. */
  const provenFirst = (champion: string, role: Role) => {
    const pros = input.pro?.first, high = input.builds?.best
    return (!pros || (pros[`${champion}|${role}`]?.[0] ?? 0) >= K.firstLeast) && (!high || (high[`${champion}|${role}`]?.games ?? 0) >= K.firstLeastHigh)
  }
  const opening = (st: DraftState) => st.side === 'blue' && !st.theirPicks.length && ROLES.every((r) => !st.ourPicks[r])
  /** The champions a list is made from, before they get their figures. */
  const fieldOf = (st: DraftState, role: Role, list: PickList, limit: number): string[] => {
    const pool = Array.isArray(list) ? list : poolOf(st, role), gone = goneOf(st, role)
    // Playing a draft out takes time, so a long list is cut to what can still reach the top of it.
    const all = (list === 'pool' || Array.isArray(list) ? pool : [...new Set([...seenIn(role), ...(list === 'meta' ? [] : pool)])]).filter((c) => !gone.has(c) && (list !== 'meta' || !opening(st) || provenFirst(c, role))), spare = 24
    return all.length > limit + spare ? rated(st, role, all).slice(0, limit + spare).map((x) => x.champion) : all
  }
  /** The board a list is judged on. */
  const seenFor = (st: DraftState, role: Role, list: PickList): DraftState => (list === 'meta' && proficiency ? { ...st, anyone: role } : st)
  const picks: Advisor['picks'] = (real, role, list, limit) => {
    const st = seenFor(real, role, list)
    const inPool = new Set(Array.isArray(list) ? list : poolOf(st, role))
    // Always the highest figure first. Only equal figures look at the usual role, the player's games and what pros pick.
    const second = (p: PickAdvice) => Number((list === 'meta' || !p.inPool) && m.second[findRow(t, p.champion, role)?.index ?? -1])
    const win = (p: PickAdvice) => p.estimate?.win ?? -1
    return fieldOf(st, role, list, limit).map((c) => advise(st, role, c, inPool))
      .sort((a, b) => win(b) - win(a) || second(a) - second(b) || (b.own?.games ?? 0) - (a.own?.games ?? 0) || onStage(b.champion, role) - onStage(a.champion, role) || (a.champion < b.champion ? -1 : 1)).slice(0, limit)
      .map((p) => { const ours = proficiency && list === 'meta' && p.estimate && overall(real, role) && advise(real, role, p.champion, inPool).estimate; return ours ? { ...p, forUs: ours.win } : p })
  }

  const topOf = (s: DraftState, r: Role) => { const own = picks(s, r, 'pool', 1).find((p) => p.estimate); return own ?? picks(s, r, 'any', 1).find((p) => p.estimate) }
  const pairNow = (st: DraftState) => { const turns = turnsOf(st); return !!turns[turns.indexOf(true) + 1] }
  const next = (st: DraftState): NextPick | null => {
    const open = ROLES.filter((r) => !st.ourPicks[r])
    if (!open.length) return null
    // The top of every open role's list, highest first. Every figure is the chance after the rest of the draft is played out,
    // so the highest one is also the best to take now.
    const high = (x: PickAdvice, y: PickAdvice) => y.estimate!.win - x.estimate!.win
    const tops = open.flatMap((r) => topOf(st, r) ?? []).sort(high)
    if (!tops.length) return null
    if (tops.length === 1) return { best: tops[0], others: [], why: open.length > 1 ? '' : `Only ${tops[0].player} is left to pick.` }
    // Two picks in one turn: the highest one with the partner that is best once it's in. Each figure already counts
    // a good partner for that turn.
    const first = tops[0], after = { ...st, ourPicks: { ...st.ourPicks, [first.role]: first.champion } }
    const partner = pairNow(st) ? open.filter((r) => r !== first.role).flatMap((r) => topOf(after, r) ?? []).sort(high)[0] : undefined
    const pair = partner && [first, advise(st, partner.role, partner.champion, new Set(poolOf(st, partner.role)))].sort(high)
    const [best, second] = pair ?? [first], others = [...(second ? [second] : []), ...tops.filter((p) => p !== first && p.role !== partner?.role)].sort(high)
    const called = (p: PickAdvice) => `${name(p.champion)} ${ROLE_LABEL[p.role].toLowerCase()}`
    // Kept short: it shares a small box with the names and the figure. What the figure counts is on the Info page.
    const few = best.untried ? `${best.player} has ${best.untried.games ? `only ${best.untried.games} game${best.untried.games === 1 ? '' : 's'}` : 'no games'} on it.` : ''
    // Someone who looks stronger right now, but loses less by waiting for their laner.
    const unseen = hidden(foesOf(st)), quick = (p: PickAdvice) => rated(st, p.role, [p.champion])[0]?.v ?? -Infinity
    const wait = others.filter((p) => p.role !== second?.role && unseen[ROLES.indexOf(p.role)] > 0.5 && quick(p) > quick(best)).sort((x, y) => quick(y) - quick(x))[0]
    const why = [few, wait ? `${called(wait)} is better kept for later.` : ''].filter(Boolean).join(' ')
    return second ? { best, second, together: partner!.estimate, others, why } : { best, others, why }
  }

  /** The part of a champion's ranked games that is in this role. */
  const mainly = (r: { index: number; champion: string }) => { const rows = t.byChampion.get(r.champion) ?? [], all = rows.reduce((x, q) => x + q.games30, 0); return (rows.find((q) => q.index === r.index)?.games30 ?? 0) / Math.max(1, all) }
  /** How much each champion counts for a role that hasn't picked: by games played, so mains weigh most. In 77 of our own Flex games this did better than an even average of the champions played five or more times (0.05 points, give or take 0.03, for five bans), and the same as an even average of everything they ever played. */
  const mainsOf = (st: DraftState, role: Role): Map<string, number> => {
    const p = st.players[role], h = p.playerId ? history[p.playerId] : undefined
    const count = new Map(p.pool.map((c) => [c, 0.5]))       // listed as theirs, even with no games on record
    if (h) for (const r of h.rows) { if (r.role === role) count.set(r.champion, (count.get(r.champion) ?? 0) + r.games * (r.queue === 'flex' ? 1 : OTHER_QUEUES)) }
    else for (const r of p.records ?? []) if (r.role === role) count.set(r.champion, (count.get(r.champion) ?? 0) + r.wins + r.losses)
    return count
  }
  /** What this player's own games against the champion add, in log-odds against us. */
  const struggle = (st: DraftState, role: Role, champion: string) => {
    const id = st.players[role].playerId, f = id ? history[id]?.foes?.find((x) => x.champion === champion && x.role === role) : undefined
    if (!f || f.games < FEWEST) return null
    return { x: (4 * (f.expected - f.wins)) / (f.games + STEADY), told: f.expected - f.wins >= SHORT ? 'It has been hard for us in past games.' : '' }
  }
  /** How hard each enemy champion is for what one role may play: the weighted sum, and which of ours it hits most. One more ban rarely changes what a role may play, so these are kept. */
  const hitCache = new Map<string, { k: number; x: number; champion: string | undefined }[]>()
  const hitsOn = (list: { row: Row; share: number }[], k: number) => {
    const key = `${k}|${list.map((o) => `${o.row.index}:${o.share}`).join()}`
    let had = hitCache.get(key)
    if (!had) { if (hitCache.size > 200) hitCache.clear(); hitCache.set(key, had = []) }
    const kept = had
    return (r: Row) => kept[r.index] ??= (() => {
      const each = list.map((o) => ({ champion: o.row.champion, x: -o.share * m.matchup[o.row.index * m.n + r.index].mean })).sort((a, b) => b.x - a.x)
      return { k, x: each.reduce((x, o) => x + o.x, 0), champion: each[0]?.champion }
    })()
  }
  /** All ban lists that rest on the same sums: the best for the team, the hardest champions per player, and what our usual bans are worth. */
  const bans = (st: DraftState): { bans: BanAdvice[]; poolBans: PoolBan[]; usualBans: UsualBan[]; worth: Map<string, number> } => {
    const gone = goneOf(st), locked = lockedOf(st), foes = foesOf(st)
    const own = ROLES.map((role) => {
      const done = locked.find((a) => a.row.role === role)
      if (done) return [{ row: done.row, share: 1 }]
      if (st.ourPicks[role]) return []       // locked, but too rare in this role to have numbers
      const list = (st.declared[role] ? [[st.declared[role]!, 1] as const] : [...mainsOf(st, role)]).filter(([c]) => !gone.has(c)).flatMap(([c, w]) => { const row = findRow(t, c, role); return row ? [{ row, share: w }] : [] })
      const all = list.reduce((x, o) => x + o.share, 0)
      return list.map((o) => ({ row: o.row, share: o.share / all }))
    }), hitsOf = own.map(hitsOn)
    // Never something one of us may still want to play.
    const wanted = new Set([...Object.values(st.declared), ...(input.stage ? [] : ROLES).filter((r) => !st.ourPicks[r]).flatMap((r) => poolOf(st, r))])
    const worth = new Map<string, number>(), per = ROLES.map(() => [] as { champion: string; against: string; x: number }[])
    const out: (BanAdvice & { order: number })[] = [], shown = 2 * Math.max(1, input.pro?.games?.recent ?? 0)
    /** How likely this enemy is to pick it. In 64 of our own Flex games the enemy's picks followed ranked popularity, with nothing added by what pros pick. */
    const likely = (r: { index: number; champion: string; role: Role }) => (input.stage ? ((input.pro?.rows[`${r.champion}|${r.role}`]?.recent?.[0] ?? 0) + (input.pro?.bans?.[r.champion] ?? 0) * mainly(r)) / shown : m.popular[r.index])
    m.byRole.forEach((rows, i) => {
      if (foes.length >= 5) return
      const harm = rows.filter((r) => !gone.has(r.champion)).map((r) => {
        const hits = hitsOf.map((f) => f(r))
        // The matchup part is multiplied by the slope below. A player's own record is already in real log-odds.
        const record = input.stage ? null : struggle(st, ROLES[i], r.champion)
        return { r, hits, told: record?.told ?? '', record: (record?.x ?? 0) / slope, x: m.base[r.index].mean + hits.reduce((x, h) => x + h.x, 0) + (record?.x ?? 0) / slope }
      })
      const mass = harm.reduce((x, h) => x + h.r.games30, 0), usual = harm.reduce((x, h) => x + h.r.games30 * h.x, 0) / Math.max(1, mass)
      for (const h of harm) {
        if (wanted.has(h.r.champion)) continue
        const gain = 25 * slope * likely(h.r) * (h.x - usual + (input.stage ? PREPARED : 0))
        worth.set(h.r.champion, Math.max(worth.get(h.r.champion) ?? 0, gain))
        // For one player only: how hard it is for their champions in lane and for them so far, times how often it shows up.
        for (const q of h.hits) if (q.x > 0 && q.champion && !st.ourPicks[ROLES[q.k]] && (q.k === i || (q.k > 2 && i > 2))) per[q.k].push({ champion: h.r.champion, against: q.champion, x: (q.x + (q.k === i ? h.record : 0)) * likely(h.r) })
        if (gain <= 0) continue
        const hard = h.hits.filter((q) => q.x > 0.04).sort((a, b) => b.x - a.x).slice(0, 2).map((q) => `${whose(st.players[ROLES[q.k]].name)} ${name(q.champion!)}`)
        const strong = m.base[h.r.index].mean > 0.04
        const high = input.builds?.bans?.[h.r.champion] ?? 0, pro = 2 * (input.pro?.bans?.[h.r.champion] ?? 0) / shown, say = high >= OFTEN_BANNED && high >= pro ? `Challenger players ban it in ${Math.round(100 * high)}% of games.` : pro >= OFTEN_BANNED ? `Pros ban it in ${Math.round(100 * pro)}% of games.` : ''
        const order = gain + (input.stage ? 0 : STRONG_SAY * Math.min(1, Math.max(high, pro) / BANNED_A_LOT))
        out.push({ champion: h.r.champion, role: h.r.role, order, points: Math.round(gain * 100) / 100, why: [h.told, hard.length ? `Hard for ${listed(hard)}.` : '', say, strong ? 'It wins a lot right now.' : '', m.popular[h.r.index] >= 0.05 ? 'You meet it often.' : ''].filter(Boolean).join(' ') || 'Slightly worse for us than what they would play instead.' })
      }
    })
    const byChampion = new Map<string, (typeof out)[number]>()
    for (const b of out.sort((x, y) => y.order - x.order)) if (!byChampion.has(b.champion)) byChampion.set(b.champion, b)
    const poolBans = per.flatMap((xs, k) => { const best = xs.sort((a, b) => b.x - a.x).filter((x, i) => xs.findIndex((y) => y.champion === x.champion) === i).slice(0, 2); return best.length ? [{ role: ROLES[k], bans: best.map(({ champion, against }) => ({ champion, against })) }] : [] })
    const file = input.ourBans, usualBans = (file?.bans ?? []).filter((b) => b.recent && !gone.has(b.champion)).sort((a, b) => b.recent - a.recent || b.games - a.games).slice(0, 5)
      .map((b) => ({ champion: b.champion, share: Math.round((100 * b.recent) / file!.recentGames), points: wanted.has(b.champion) ? null : Math.round(100 * (worth.get(b.champion) ?? 0)) / 100 }))
    return { bans: [...byChampion.values()].slice(0, 10).map(({ order: _, ...b }) => b), poolBans, usualBans, worth }
  }
  /** What our bans add up to, in points, each worked out with the ones before it already gone. A ban on something we play, or on a weak champion, adds nothing. What their bans cost us isn't in it. */
  const banGain = (st: DraftState, ours: string[]): number => {
    const before = st.bans.filter((c) => !ours.includes(c))
    return ours.reduce((sum, c, i) => sum + (bans({ ...st, bans: [...before, ...ours.slice(0, i)] }).worth.get(c) ?? 0), 0)
  }

  /**
   * Bans for the patch alone: how much stronger than the usual pick a champion is, times how often enemies pick it. The same
   * sum as `bans`, without anything about our players or champions.
   */
  const metaBans = (st: DraftState): MetaBan[] => {
    const gone = goneOf(st), sums = new Map<string, { gain: number; seen: number; top: { x: number; r: (typeof t.rows)[number] } }>()
    for (const rows of m.byRole) {
      const usual = rows.reduce((x, r) => x + m.popular[r.index] * m.base[r.index].mean, 0)
      for (const r of rows) {
        if (gone.has(r.champion)) continue
        const x = m.popular[r.index], gain = x * (m.base[r.index].mean - usual), o = sums.get(r.champion)
        sums.set(r.champion, { gain: (o?.gain ?? 0) + gain, seen: (o?.seen ?? 0) + 2 * x, top: o && o.top.x >= x ? o.top : { x, r } })
      }
    }
    return [...sums].filter(([, s]) => s.gain > 0).sort((a, b) => b[1].gain - a[1].gain).slice(0, 20).map(([champion, s]) => {
      const all = t.byChampion.get(champion)!, games = all.reduce((x, r) => x + r.games, 0), wins = all.reduce((x, r) => x + r.wins, 0)
      return { champion, role: s.top.r.role, win: Math.round((1000 * wins) / Math.max(1, games)) / 10, seen: Math.round(100 * s.seen) }
    })
  }

  const mostBanned = (st: DraftState, shares: Record<string, number>, games = 1): BanShare[] => {
    const gone = goneOf(st)
    return Object.entries(shares).filter(([c]) => !gone.has(c)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([champion, x]) => ({ champion, share: Math.round((100 * x) / games) }))
  }

  /**
   * One running chance through the draft: every pick in the order made, then the chosen rune pages, then the chosen buys.
   * A change of null had no reliable effect, so the figure stays where it was. Enemy runes and items count as usual.
   */
  /** Picks without win data in their role, such as Yuumi top. Nothing we have says how bad they are, so there's no win chance with one in. */
  const noDataOf = (st: DraftState, foes: Spread[]): NonNullable<Advice['noData']> => [
    ...ROLES.flatMap((role) => { const c = st.ourPicks[role]; return c && !findRow(t, c, role) ? [{ ours: true, champion: c, role }] : [] }),
    ...foes.filter((f) => !f.rows.length).map((f) => ({ ours: false, champion: f.champion, role: f.role ?? null })),
  ]

  /** The draft as it stood after each pick. */
  const boards = (st: DraftState, made: Made[]): DraftState[] => {
    const foes = st.theirPicks.map((e) => (typeof e === 'string' ? { champion: e } : e))
    let now: DraftState = { ...st, ourPicks: {}, theirPicks: [] }
    return made.map((p) => {
      if (p.ours && p.role) now = { ...now, ourPicks: { ...now.ourPicks, [p.role]: p.champion } }
      else if (!p.ours) now = { ...now, theirPicks: [...now.theirPicks, foes.find((e) => e.champion === p.champion) ?? { champion: p.champion, role: p.role ?? undefined }] }
      return now
    })
  }
  /** Works out the played-out drafts a call needs, one at a time. They are remembered, so the call itself is then quick. */
  function* prepare(st: DraftState, what: Slow): Generator<void> {
    if (what === 'next') {
      const open = ROLES.filter((r) => !st.ourPicks[r])
      const tops = function* (s: DraftState, roles: Role[]) { for (const role of roles) { yield* prepare(s, { role, list: 'pool', limit: 1 }); if (!picks(s, role, 'pool', 1)[0]?.estimate) yield* prepare(s, { role, list: 'any', limit: 1 }) } }
      yield* tops(st, open)
      const first = open.flatMap((r) => topOf(st, r) ?? []).sort((x, y) => y.estimate!.win - x.estimate!.win)[0]
      if (first && pairNow(st)) yield* tops({ ...st, ourPicks: { ...st.ourPicks, [first.role]: first.champion } }, open.filter((r) => r !== first.role))
      return
    }
    if ('made' in what) { for (const s of boards(st, what.made)) { outlook(s); yield } return }
    const { role, list, limit } = what, on = seenFor(st, role, list), take = (s: DraftState, c: string): DraftState => ({ ...s, ourPicks: { ...s.ourPicks, [role]: c } })
    for (const c of fieldOf(on, role, list, limit)) { outlook(take(on, c)); yield }
    if (!proficiency || list !== 'meta' || !overall(st, role)) return
    const best = fieldOf(on, role, list, limit).map((c) => ({ c, x: outlook(take(on, c)).mean })).sort((a, b) => b.x - a.x).slice(0, limit)
    for (const { c } of best) { outlook(take(st, c)); yield }
  }

  const track = (st: DraftState, made: Made[], choices: Choices, theirs?: 'runes' | 'runes and items'): Step[] => {
    const seen = boards(st, made), win = (n: Num) => 100 * sig(n.mean * slope)
    let all = sideOf(st)
    // The side comes in with the first champion, so an empty board has no steps.
    const steps: Step[] = made.length ? [{ kind: 'side', ours: true, role: null, id: st.side, change: points(win(all) - 50), after: estimate(all, slope) }] : []
    for (const [i, p] of made.entries()) {
      const now = seen[i]
      const next = outlook(now), known = p.role && p.ours ? !!findRow(t, p.champion, p.role) : !!foesOf(now).find((f) => f.champion === p.champion)?.rows.length
      steps.push({ kind: 'pick', ours: p.ours, role: p.role, id: p.champion, change: known ? points(win(next) - win(all)) : null, after: estimate(next, slope), ...(known ? {} : { counted: false as const }), ...(noDataOf(now, foesOf(now)).length ? { noData: true as const } : {}) })
      all = next
    }
    const enemies = foesOf(st), blind = noDataOf(st, enemies).length ? { noData: true as const } : {}
    const add = (kind: 'rune' | 'item', role: Role, id: string, n: Num | null, ours = true) => {
      const next = n ? { mean: all.mean + (ours ? n.mean : -n.mean) / slope, var: all.var + n.var / slope ** 2 } : all
      steps.push({ kind, ours, role, id, change: n ? points(win(next) - win(all)) : null, after: estimate(next, slope), ...blind })
      all = next
    }
    for (const role of ROLES) { const c = st.ourPicks[role], id = choices[role]?.rune; if (c && id) add('rune', role, id, builds?.runeAdds(c, role, enemies, id) ?? null) }
    // They get what we'd suggest if we were them: the page with the highest win chance into our five, then the first buy at each step.
    const us = !theirs ? [] : ROLES.flatMap((r): Spread[] => { const c = st.ourPicks[r], row = c && findRow(t, c, r); return row ? [{ champion: c, rows: [{ row, weight: 1 }] }] : [] })
    const they = theirs && builds ? made.flatMap((p) => (!p.ours && p.role ? [{ champion: p.champion, role: p.role }] : [])) : []
    for (const p of they) { const page = builds!.runes(p.champion, p.role, us)[0]; if (page) add('rune', p.role, page.id, builds!.runeAdds(p.champion, p.role, us, page.id), false) }
    for (const role of ROLES) { const c = st.ourPicks[role]; if (c) for (const id of choices[role]?.items ?? []) add('item', role, id, builds?.itemAdds(c, role, enemies, id) ?? null) }
    if (theirs === 'runes and items') for (const p of they) for (let n = builds!.items(p.champion, p.role, us)[0]; n; n = n.children[0]) if (!n.written) add('item', p.role, n.id, builds!.itemAdds(p.champion, p.role, us, n.id), false)
    return steps
  }

  /** The three champions of its own role it does best and worst into, by the steadied matchup numbers. Ones hardly anybody plays there are left out. */
  const lanes = (champion: string, role: Role): Lanes | null => {
    const row = findRow(t, champion, role)
    if (!row) return null
    const all = m.byRole[ROLES.indexOf(role)].filter((r) => r !== row && m.popular[r.index] >= COUNTER_SEEN).map((r) => ({ champion: r.champion, points: points(m.matchup[row.index * m.n + r.index].mean * 25 * slope) }))
    const top = (sign: number) => all.filter((x) => sign * x.points >= COUNTER_GAP).sort((x, y) => sign * (y.points - x.points)).slice(0, 3)
    return { good: top(1), bad: top(-1) }
  }

  return {
    source: { name: input.draft.source, patch: input.draft.patch, date: input.draft.date.slice(0, 10), rough: false, note: `From the draft alone, so it can't see how well either team plays. On ${TESTED.games.toLocaleString('en-US')} new ${TESTED.where}, it called ${TESTED.right}% right, against ${TESTED.side}% for always naming the side that wins more. ${TESTED.note ? TESTED.note + ' ' : ''}Gaps of a point or two are not firm. Until the enemy laner has picked, a champion is judged as if they answer with their best counter out of ${['zero', 'one', 'two', 'three', 'four', 'five'][K.answers] ?? K.answers} champions.` },
    overview: (st, without): Advice => { const foes = foesOf(st), us = lockedOf(st), noData = noDataOf(st, foes); return { noData, team: !noData.length && (us.length || foes.length) ? estimate(outlook(st), slope) : null, next: without ? null : next(st), ...(({ worth: _, ...lists }) => lists)(bans(st)), meta: metaBans(st), topBans: mostBanned(st, input.builds?.bans ?? {}), proBans: mostBanned(st, input.pro?.bans ?? {}, Math.max(1, input.pro?.games?.recent ?? 0)), mix: { ours: mixOf(us.map((a) => a.row.champion), shareOf(us)), theirs: mixOf(foes.map((f) => f.champion), shareOf(foes.map((f) => ({ row: { damage: [0, 1, 2].map((i) => f.rows.reduce((x, r) => x + r.weight * r.row.damage[i], 0)) as [number, number, number] } })))) } } },
    sideGain: (st) => points(100 * sig(sideOf(st).mean * slope) - 50),
    banGain,
    picks,
    track,
    lanes,
    prepare,
    checks: input.checks ? createChecks(input.checks, { m, slope, mix: MIX, barely: BARELY, proficiency, name, locked: lockedOf, foes: foesOf, own: ownOf, known: (st, role) => (overall(st, role)?.games ?? 0) >= ENOUGH_GAMES, tank, share: shareOf, picks: (st, role) => picks(st, role, 'pool', 99) }) : undefined,
    runes: (st, role) => { const c = playing(st, role); return c && builds ? builds.runes(c, role, foesOf(st)) : [] },
    items: (st, role) => { const c = playing(st, role); return c && builds ? builds.items(c, role, foesOf(st)) : [] },
  }
}
