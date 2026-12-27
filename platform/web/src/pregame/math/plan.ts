// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Who should take our next pick. Plays the rest of the draft out many times: the enemy picks what people really play,
// with the best counter they have where our laner is already shown, and we answer with the best we have left. The same made-up drafts are used for every
// choice, so the difference between two choices is steadier than either number.
import { ROLES } from '../engine/types.ts'
import type { Row } from '../draft/types.ts'
import { ANSWERS, LEAN, type Counter } from './counter.ts'
import { into, LOPSIDED, type Spread, type Tables } from './model.ts'
import { K } from './settings.ts'

export const DRAFTS = K.drafts

export interface Option { role: number; row: Row; player: number }      // player: log-odds from their own record
export interface PlanInput {
  m: Tables
  ours: Option[]                      // locked
  pools: Option[][]                   // by role, empty when that role is locked
  theirs: Spread[]
  gone: Set<string>                   // bans and picks
  order: boolean[]                    // turns left, first one is ours. true: ours
  drafts?: number
  answers?: number                    // how many champions the enemy laner chooses from, left out: ANSWERS
  counter: Counter
  habits?: number[][]                 // by turn of the whole draft (0 to 9), how often pros pick each role then
  first?: Option[][]                  // which starts to compare: our next pick, our next two, or [] for the draft as it is; left out: every single pick
}
/** `ahead`: how much better the best start is than this one, with its error from the made-up drafts. */
export interface PlanResult { options: Option[]; value: number; ahead: number; error: number }

/** A small repeatable number source, so the same draft always gives the same answer. */
export function numbers(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

const TOP = K.likelyPicks

/** The tables as plain numbers. This runs thousands of times for one screen, so it avoids looking anything up by name. */
interface Plain { E: Float64Array; lean: Float64Array; P: Float64Array; base: Float64Array; champion: Int32Array; id: Map<string, number>; role: Int32Array; all: Float64Array; tilt: Float64Array; luck: Map<string, Luck> }
const plains = new WeakMap<Tables, Plain>()
function plainOf(m: Tables): Plain {
  let t = plains.get(m)
  if (!t) {
    const id = new Map<string, number>(), rows = m.byRole.flat(), champion = new Int32Array(m.n), role = new Int32Array(m.n)
    for (const r of rows) { if (!id.has(r.champion)) id.set(r.champion, id.size); champion[r.index] = id.get(r.champion)!; role[r.index] = ROLES.indexOf(r.role) }
    // Simple loops: this runs once, while the page opens.
    const all = m.n * m.n, E = new Float64Array(all), lean = new Float64Array(all), P = new Float64Array(all), of = (f: (i: number) => number) => Float64Array.from(m.base, (_, i) => f(i))
    for (let i = 0; i < all; i++) { E[i] = m.matchup[i].mean; lean[i] = Math.exp(-LEAN * E[i]); P[i] = m.pair[i].mean }
    t = { E, lean, P, base: of((i) => m.base[i].mean), champion, id, role, all: of((i) => m.damage[i].all), tilt: of((i) => m.damage[i].tilt), luck: new Map() }
    plains.set(m, t)
  }
  return t
}
/** What chance decides in every made-up draft: the hidden roles of the enemies shown, the roles of the picks to come, and a roll for each turn. */
interface Luck { seen: number[][]; used: number[]; open: number[][]; rolls: Float64Array }
function luckOf(plain: Plain, theirs: Spread[], order: boolean[], habits: number[][] | undefined, drafts: number): Luck {
  const key = JSON.stringify([drafts, order, habits, theirs.map((s) => s.rows.map((r) => [r.row.index, r.weight]))]), had = plain.luck.get(key)
  if (had) return had
  const out: Luck = { seen: [], used: [], open: [], rolls: new Float64Array(drafts * order.length) }
  for (let d = 0; d < drafts; d++) {
    // Settle the hidden roles for this draft, then give every enemy turn its own fixed luck.
    const luck = numbers(d * 7919 + 17), seen: number[] = [], open: number[] = []
    let used = 0
    for (const s of theirs) { let u = luck(), k = s.rows.findIndex((r) => (u -= r.weight) <= 0); if (k < 0) k = 0; if (s.rows[k]) { const i = s.rows[k].row.index; used |= 1 << plain.role[i]; seen.push(i) } }
    // The enemy's roles come in the order pros take them, as far as they are still open.
    const rest = [0, 1, 2, 3, 4].filter((r) => !(used & (1 << r)))
    order.forEach((us, turn) => {
      const u = luck()
      if (us || !rest.length) return
      const w = rest.map((r) => habits?.[10 - order.length + turn]?.[r] ?? 1)
      let x = u * w.reduce((a, b) => a + b, 0), k = w.findIndex((y) => (x -= y) <= 0)
      if (k < 0) k = 0
      open.push(...rest.splice(k, 1))
    })
    order.forEach((_, turn) => { out.rolls[d * order.length + turn] = luck() })
    out.seen.push(seen); out.used.push(used); out.open.push(open)
  }
  if (plain.luck.size >= 12) plain.luck.clear()
  plain.luck.set(key, out)
  return out
}
/** One of our choices with everything about it that stays the same in every made-up draft. `into` is `known` plus the enemies picked so far. */
interface Choice { role: number; i: number; at: number; champion: number; known: number; habit: number; cost: number; all: number; tilt: number; into: number }

export function planPicks(input: PlanInput): PlanResult[] {
  const { m, ours, pools, theirs, gone, order } = input
  const drafts = input.drafts ?? DRAFTS, answers = input.answers ?? ANSWERS, n = m.n, c = input.counter
  const plain = plainOf(m), { E, lean, P, base, champion, id } = plain
  const firsts = input.first ?? pools.flat().map((o) => [o])
  const common = m.byRole.map((rows) => [...rows].sort((a, b) => b.games30 - a.games30).filter((r) => !gone.has(r.champion)).slice(0, TOP)), rowsIn = common.map((rows) => Int32Array.from(rows, (r) => r.index))
  const choices = new Map<Option, Choice>()
  const choice = (o: Option): Choice => {
    let x = choices.get(o)
    if (!x) {
      const known = m.base[o.row.index].mean + o.player + theirs.reduce((y, s) => y + into(m, o.row, s).mean, 0) + ours.reduce((y, q) => y + P[o.row.index * n + q.row.index], 0), d = m.damage[o.row.index]
      choices.set(o, x = { role: o.role, i: o.row.index, at: o.row.index * n, champion: champion[o.row.index], known, habit: Math.min(0, c.habit(o.row)), cost: c.lane(o.row, gone), all: d.all, tilt: d.tilt, into: known })
    }
    return x
  }
  const locked = ours.map(choice), lists = pools.map((p) => p.map(choice)), starts = firsts.map((f) => f.map(choice))
  // Hardest first: the enemy laner's champions against each of ours.
  const hardest = new Map<number, Int32Array>()
  const answersTo = (o: Choice) => { let x = hardest.get(o.i); if (!x) { x = Int32Array.from(common[o.role].map((_, k) => k).sort((a, b) => E[o.at + common[o.role][a].index] - E[o.at + common[o.role][b].index])); hardest.set(o.i, x) } return x }
  // What a set of champions costs in damage mix, with the roles in `open` counted as they usually are.
  const usualAll = m.usual.map((u) => u.all), usualTilt = m.usual.map((u) => u.tilt), spreads = Array.from({ length: 32 }, (_, open) => m.usual.reduce((x, u, r) => (open & (1 << r) ? x + u.spread : x), 0))
  const mixCost = (all: number, tilt: number, open: number) => {
    for (let r = 0; r < 5; r++) if (open & (1 << r)) { all += usualAll[r]; tilt += usualTilt[r] }
    return all ? -LOPSIDED * (tilt * tilt + spreads[open]) / (all * all) : 0
  }
  const sums = firsts.map(() => new Float64Array(drafts)), goneIds = new Uint8Array(id.size), out = new Uint8Array(id.size), w = new Float64Array(TOP)
  for (const x of gone) { const k = id.get(x); if (k !== undefined) goneIds[k] = 1 }
  // How often each enemy choice is picked beside the team a start begins with, which is the same in every draft. The rest of our team comes on top.
  const before = starts.map((first) => { const team = [...locked, ...first]; return common.map((rows, role) => { const lane = team.find((o) => o.role === role); return Float64Array.from(rows, (r) => { let x = r.games30; for (const o of team) if (o !== lane) x *= lean[o.at + r.index]; return x }) }) })
  const luck = luckOf(plain, theirs, order, input.habits, drafts), stops = luck.rolls.map((x) => 1 - x ** (1 / answers)), team: Choice[] = [], foes = new Int32Array(10)

  for (let at = 0; at < starts.length; at++) {
    const first = starts[at], begin = locked.length + first.length, pair = first[1] ? P[first[0].at + first[1].i] : 0
    for (let d = 0; d < drafts; d++) {
      const seen = luck.seen[d], open = luck.open[d]
      let shown = luck.used[d], ourOpen = 31, all = 0, tilt = 0, value = pair, foeTurn = 0, met = seen.length, counted = -1
      for (let q = 0; q < met; q++) foes[q] = seen[q]
      out.set(goneIds); team.length = 0
      for (const o of locked) team.push(o)
      for (const o of first) team.push(o)
      for (const o of team) { ourOpen &= ~(1 << o.role); all += o.all; tilt += o.tilt }
      for (const o of first) { out[o.champion] = 1; value += o.known + (shown & (1 << o.role) ? 0 : o.habit) }
      for (let turn = first.length; turn < order.length; turn++) {
        if (!order[turn]) {
          const role = open[foeTurn++]
          if (role === undefined) continue
          const rows = rowsIn[role], often = before[at][role]
          let lane: Choice | undefined, sum = 0
          for (const o of team) if (o.role === role) { lane = o; break }
          for (let k = 0; k < rows.length; k++) {
            let x = 0
            if (!out[champion[rows[k]]]) { x = often[k]; for (let q = begin; q < team.length; q++) if (team[q] !== lane) x *= lean[team[q].at + rows[k]] }
            w[k] = x; sum += x
          }
          let pick = rows[0], so = 0
          if (lane) {
            // Hardest counter first: walk down until the chance that none of their champions is better runs out.
            const stop = sum * stops[d * order.length + turn], hard = answersTo(lane)
            for (let q = 0; q < hard.length; q++) { const k = hard[q]; if (w[k] > 0) { pick = rows[k]; if ((so += w[k]) >= stop) break } }
          } else { const stop = luck.rolls[d * order.length + turn] * sum; for (let k = 0; k < rows.length; k++) if (w[k] > 0) { pick = rows[k]; if ((so += w[k]) >= stop) break } }
          if (pick === undefined) continue
          shown |= 1 << role
          value -= base[pick]
          for (let q = 0; q < met; q++) value -= P[foes[q] * n + pick]
          for (const o of team) value += E[o.at + pick]
          foes[met++] = pick; out[champion[pick]] = 1
        } else {
          // Take the pick we would miss most: the best one, against the average of that role's own list.
          const now = mixCost(all, tilt, ourOpen)
          let best: Choice | null = null, gap = -Infinity, gain = 0
          for (let r = 0; r < 5; r++) {
            if (!(ourOpen & (1 << r))) continue
            const list = lists[r], open = ourOpen & ~(1 << r), hidden = !(shown & (1 << r))
            let top: Choice | null = null, high = -Infinity, topMix = 0, total = 0, k = 0
            for (let q = 0; q < list.length; q++) {
              const o = list[q]
              if (out[o.champion]) continue
              let v = counted < 0 ? o.known : o.into
              for (let f = counted < 0 ? seen.length : counted; f < met; f++) v += E[o.at + foes[f]]
              o.into = v
              for (let f = locked.length; f < team.length; f++) v += P[o.at + team[f].i]
              if (hidden) v += o.cost
              const change = mixCost(all + o.all, tilt + o.tilt, open) - now
              v += change; total += v; k++
              if (v > high) { high = v; top = o; topMix = change }
            }
            if (top && high - total / k > gap) { gap = high - total / k; best = top; gain = high - topMix + (hidden ? top.habit - top.cost : 0) }
          }
          counted = met
          if (!best) continue
          team.push(best); ourOpen &= ~(1 << best.role); all += best.all; tilt += best.tilt; out[best.champion] = 1; value += gain
        }
      }
      // Their damage mix, with the roles nobody filled counted as usual.
      let theirAll = 0, theirTilt = 0, empty = 31
      for (let q = 0; q < met; q++) { theirAll += plain.all[foes[q]]; theirTilt += plain.tilt[foes[q]]; empty &= ~(1 << plain.role[foes[q]]) }
      sums[at][d] = value + mixCost(all, tilt, ourOpen) - mixCost(theirAll, theirTilt, empty)
    }
  }
  const got = firsts.map((options, i) => ({ options, all: sums[i], value: sums[i].reduce((a, b) => a + b, 0) / drafts })).sort((a, b) => b.value - a.value)
  return got.map(({ options, all, value }) => {
    const ahead = got[0].value - value, spread = all.reduce((x, v, d) => x + (got[0].all[d] - v - ahead) ** 2, 0) / Math.max(1, drafts - 1)
    return { options, value, ahead, error: Math.sqrt(spread / drafts) }
  })
}
