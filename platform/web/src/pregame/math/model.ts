// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// The draft model: a log-odds sum of champion strength, matchups, pairs and the player's own record.
// Every part is steadied by how much that kind of number really varies (see TAU), measured on DraftGap's
// 30-day data by separating real spread from sampling noise. Pure functions, no clock, no randomness.
import { ROLES, type Role } from '../engine/types.ts'
import type { DraftTables, Row } from '../draft/types.ts'
import { errorOf, K } from './settings.ts'

export const sig = (x: number) => 1 / (1 + Math.exp(-x))
export const logit = (p: number) => { const q = Math.min(0.999, Math.max(0.001, p)); return Math.log(q / (1 - q)) }

/** Real spread of a matchup edge, in log-odds, by [our role][their role]. 0.09 is about 2.2 points of win chance. */
export const TAU_MATCHUP = K.matchupSpread
/** The same for two champions on one team. Outside bot lane this is close to nothing. */
export const TAU_PAIR = K.pairSpread
/** How far a champion's strength moves between patches: 0.34 points. */
export const DRIFT = K.drift
/** Spread of a player's own strength on a champion against their usual level: 3 points. In 78,668 games by 1,129 players a record only predicted the next game when steadied this hard. */
export const TAU_PLAYER = K.playerSpread

/** A champion's general strength counts in full, times the SLOPE in advisor.ts like the matchups. 0.75 before the test below. */
export const STRENGTH = K.strength
/**
 * How much of a champion's extra strength in high-rank games counts. It held on Challenger games (0.57), but on 22,566 new
 * Ranked Flex games from Gold to Diamond the win chance was more accurate without it, and with STRENGTH at 1. So it is 0.
 */
const HIGH_RANK = K.highRank / K.slope
/**
 * Pro results count on top, after team strength, side and draft are taken out, and with a game losing half its weight every
 * 40 days. Per game that is far more than a ranked game gets. 0.27 is what 68,680 ranked games supported (0.27, give or take
 * 0.12, on the same patches, and nothing measurable from pro games four patches old). At full value it called ranked games
 * worse and pro games better. Challenger and Grandmaster results added nothing beyond Master and up.
 */
const PRO = K.proResults / K.slope
/**
 * A champion's win rate in a second role flatters it: it is picked there less often, by fewer people, when it suits them.
 * What that cost in 75,855 unseen games, in log-odds by role (0.04 is a point). None in top lane.
 * Second role: under SECOND of the champion's own games.
 */
export const SECOND_ROLE = K.secondRole, SECOND = K.secondShare, SCALE = K.slope

/**
 * A team whose damage is nearly all one kind loses more than its champions and matchups say. Measured on 68,680 ranked games:
 * 2.24 log-odds, give or take 0.55, for the squared distance of the magic share from 0.454. It also made held-out games easier
 * to call. 9,122 pro games point the same way but can't confirm it (1.6, give or take 2.7). Front line, engage, crowd control,
 * range, protection and scaling were tested the same way and showed nothing, so they never move a figure.
 */
export const EVEN = K.evenMagic, LOPSIDED = K.lopsided / K.slope, LOPSIDED_VAR = (errorOf('lopsided') / K.lopsided) ** 2

export interface Num { mean: number; var: number }
const add = (a: Num, b: Num, w = 1): Num => ({ mean: a.mean + w * b.mean, var: a.var + w * w * b.var })
export const ZERO: Num = { mean: 0, var: 0 }

/** Steady an observed edge toward zero. `games` were won at `rate` where `expected` (log-odds) was the norm. */
export function steady(wins: number, games: number, expected: number, tau: number): Num {
  const prior = tau * tau
  if (!games || !prior) return { mean: 0, var: prior }
  const p = sig(expected), info = games * p * (1 - p)
  const seen = (wins / games - p) / (p * (1 - p))
  const v = 1 / (1 / prior + info)
  return { mean: seen * info * v, var: v }
}

export interface Tables { t: DraftTables; n: number; base: Num[]; matchup: Num[]; pair: Num[]; popular: number[]; byRole: Row[][]; second: boolean[]; damage: Damage[]; usual: Damage[] }
/** Damage a champion deals (`all`), how far its magic part is above EVEN (`tilt`, times `all`), and how much `tilt` varies. */
export interface Damage { all: number; tilt: number; spread: number }

/** Works out every steadied number once. Takes about 100 ms for 500 rows, so do it at start-up. */
export function buildTables(t: DraftTables, high: Record<string, { edge: number }> = {}, pro: Record<string, number> = {}): Tables {
  const n = t.n
  const raw = t.rows.map((r) => (r.games30 ? logit(r.wins30 / r.games30) : 0))
  const base = t.rows.map((r): Num => {
    // The 30-day record includes this patch. The rest of it is the starting point, this patch then moves it.
    const older = Math.max(0, r.games30 - r.games), oldWins = Math.max(0, r.wins30 - r.wins)
    const start = steady(oldWins, older, 0, K.strengthSpread)
    const v0 = start.var + DRIFT * DRIFT
    const p = sig(start.mean), info = r.games * p * (1 - p)
    if (!info) return { mean: start.mean, var: v0 }
    const v = 1 / (1 / v0 + info)
    return { mean: start.mean + ((r.wins / r.games - p) / (p * (1 - p))) * info * v, var: v }
  })
  const own = new Map<string, number>()
  for (const r of t.rows) own.set(r.champion, (own.get(r.champion) ?? 0) + r.games30)
  t.rows.forEach((r, i) => {
    base[i] = { mean: STRENGTH * base[i].mean + HIGH_RANK * (high[`${r.champion}|${r.role}`]?.edge ?? 0) + PRO * (pro[`${r.champion}|${r.role}`] ?? 0) - (r.games30 < SECOND * own.get(r.champion)! ? SECOND_ROLE[ROLES.indexOf(r.role)] / SCALE : 0), var: STRENGTH ** 2 * base[i].var }
  })
  const matchup: Num[] = new Array(n * n).fill(ZERO), pair: Num[] = new Array(n * n).fill(ZERO)
  const roles = t.rows.map((r) => ROLES.indexOf(r.role))
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const ra = roles[a], rb = roles[b], k = a * n + b, j = b * n + a
    const m = steady(t.matchupWins[k], t.matchupGames[k], raw[a] - raw[b], TAU_MATCHUP[ra][rb])
    matchup[k] = m; matchup[j] = { mean: -m.mean, var: m.var }
    pair[k] = pair[j] = steady(t.synergyWins[k], t.synergyGames[k], raw[a] + raw[b], TAU_PAIR[ra][rb])
  }
  const byRole = ROLES.map((r) => t.rows.filter((x) => x.role === r))
  const sum = byRole.map((rows) => rows.reduce((x, r) => x + r.games30, 0))
  const damage = t.rows.map((r): Damage => { const all = r.damage[0] + r.damage[1] + r.damage[2]; return { all, tilt: r.damage[1] - EVEN * all, spread: 0 } })
  const usual = byRole.map((rows, i): Damage => {
    const w = (f: (r: Row) => number) => rows.reduce((x, r) => x + r.games30 * f(r), 0) / Math.max(1, sum[i]), tilt = w((r) => damage[r.index].tilt)
    return { all: w((r) => damage[r.index].all), tilt, spread: w((r) => (damage[r.index].tilt - tilt) ** 2) }
  })
  return { t, n, damage, usual, second: t.rows.map((r) => r.games30 < SECOND * own.get(r.champion)!), base, matchup, pair, byRole, popular: t.rows.map((r) => r.games30 / Math.max(1, sum[ROLES.indexOf(r.role)])) }
}

export interface Enemy { champion: string; role?: Role | null }
/** `rows` is empty when there are no numbers for it. `role` is then the role it was given, if any. */
export interface Spread { champion: string; rows: { row: Row; weight: number }[]; role?: Role }

/**
 * Each enemy champion spread over the roles it could be in, given that five enemies take five different roles. When the roles
 * we have numbers for can't hold them all, as few as possible play one without: their weights add up to less than 1.
 */
export function enemyRoles(m: Tables, enemies: Enemy[]): Spread[] {
  const list = enemies.slice(0, 5)
  const options = list.map((e) => {
    const rows = m.t.byChampion.get(e.champion) ?? []
    const total = rows.reduce((x, r) => x + r.games30, 0) || 1
    const set = e.role ? rows.filter((r) => r.role === e.role) : rows
    return set.map((row) => ({ row, w: e.role ? 1 : row.games30 / total }))
  })
  const known = options.map((o, i) => (o.length ? i : -1)).filter((i) => i >= 0)
  const mass = options.map((o) => o.map(() => 0))
  const chosen: number[] = []
  let all = 0
  const walk = (k: number, used: number, w: number, spare: number) => {
    if (k === known.length) { if (spare) return; all += w; known.forEach((i, x) => { if (chosen[x] >= 0) mass[i][chosen[x]] += w }); return }
    options[known[k]].forEach((o, x) => {
      const bit = 1 << ROLES.indexOf(o.row.role)
      if (used & bit) return
      chosen[k] = x; walk(k + 1, used | bit, w * o.w, spare)
    })
    if (spare) { chosen[k] = -1; walk(k + 1, used, w, spare - 1) }
  }
  for (let without = 0; !all && without < known.length; without++) walk(0, 0, 1, without)
  return list.map((e, i) => ({
    champion: e.champion,
    rows: options[i].map((o, x) => ({ row: o.row, weight: all ? mass[i][x] / all : o.w })).filter((o) => o.weight > 1e-6),
    ...(e.role && !options[i].length ? { role: e.role } : {}),
  }))
}

export const mix = (parts: { n: Num; w: number }[]): Num => {
  const mean = parts.reduce((x, p) => x + p.w * p.n.mean, 0)
  return { mean, var: parts.reduce((x, p) => x + p.w * (p.n.var + (p.n.mean - mean) ** 2), 0) }
}
export const into = (m: Tables, row: Row, enemy: Spread): Num => mix(enemy.rows.map((e) => ({ n: m.matchup[row.index * m.n + e.row.index], w: e.weight })))
export const sumOf = (xs: Num[]): Num => xs.reduce((a, b) => add(a, b), ZERO)

export interface Own { games: number; wins: number }
/** The player's own record on a champion, against what the champion usually does and how they do overall. */
export function playerPart(own: Own | null, overall: Own | null, base: number): Num {
  const level = overall ? steady(overall.wins, overall.games, 0, K.playerLevel).mean : 0
  return steady(own?.wins ?? 0, own?.games ?? 0, base + level, TAU_PLAYER)
}

/**
 * What practice is worth, in points, by games already played on the champion. From 78,668 games by 1,129 players, each seen
 * for about 100 games, so it holds only where we have a fair part of a player's games too. The first is give or take 0.8.
 */
export const practice = (games: number): number => K.practice.find(([under]) => under === null || games < under)![1]!

/** What the damage mix costs a team, in log-odds, never above 0. Roles still open count as that role usually is. */
export function lopsided(m: Tables, shown: { row: Row; weight: number }[]): number {
  let all = 0, tilt = 0, spread = 0
  const open = [1, 1, 1, 1, 1]
  for (const s of shown) { const d = m.damage[s.row.index]; all += s.weight * d.all; tilt += s.weight * d.tilt; open[ROLES.indexOf(s.row.role)] -= s.weight }
  open.forEach((o, i) => { if (o > 1e-9) { all += o * m.usual[i].all; tilt += o * m.usual[i].tilt; spread += o * m.usual[i].spread } })
  return all ? -LOPSIDED * (tilt * tilt + spread) / (all * all) : 0
}

export interface Ally { row: Row; player: Num }
export interface Total { all: Num; allies: Num; enemies: Num; matchups: Num; pairs: Num; players: Num; balance: Num }
/** Our log-odds from what is shown. Picks that are still open count as average. */
export function total(m: Tables, allies: Ally[], enemies: Spread[]): Total {
  const a = sumOf(allies.map((x) => m.base[x.row.index]))
  const players = sumOf(allies.map((x) => x.player))
  const e = sumOf(enemies.map((s) => mix(s.rows.map((r) => ({ n: m.base[r.row.index], w: r.weight })))))
  const matchups = sumOf(allies.flatMap((x) => enemies.map((s) => into(m, x.row, s))))
  let pairs = ZERO
  allies.forEach((x, i) => { for (let j = 0; j < i; j++) pairs = add(pairs, m.pair[x.row.index * m.n + allies[j].row.index]) })
  enemies.forEach((x, i) => { for (let j = 0; j < i; j++) pairs = add(pairs, mix(x.rows.flatMap((p) => enemies[j].rows.filter((q) => q.row.role !== p.row.role).map((q) => ({ n: m.pair[p.row.index * m.n + q.row.index], w: p.weight * q.weight })))), -1) })
  const mean = lopsided(m, allies.map((x) => ({ row: x.row, weight: 1 }))) - lopsided(m, enemies.flatMap((s) => s.rows))
  const balance = { mean, var: mean * mean * LOPSIDED_VAR }
  return { all: add(add(add(add(add(a, e, -1), matchups), pairs), players), balance), allies: a, enemies: e, matchups, pairs, players, balance }
}
