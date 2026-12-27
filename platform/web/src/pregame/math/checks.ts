// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Six quick checks on our draft: comfort, roles, damage, front line, crowd control and lanes.
//
// The six checks and three of the cut-offs (5% of games in a role, the least crowd-controlling 15% of teams, 3 points behind
// in lane) are taken from flex-review by gavrieaquino, https://github.com/gavrieaquino/flex-review, under this licence:
//
// MIT License
//
// Copyright (c) 2026 gavrieaquino
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
// files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
// modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
// Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
// Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
// WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
// ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// The points are always the draft model's own, so a check never adds anything to the win chance. Tested on 75,892 ranked games,
// none of the six told us anything the model didn't already count. Front line and crowd control had no reliable effect at all.
import type { Check, CheckId, PickAdvice } from '../advice/types.ts'
import type { DraftState } from '../draft/types.ts'
import { ROLES, ROLE_LABEL, type Role } from '../engine/types.ts'
import { SECOND_ROLE, into, lopsided, practice, type Ally, type Own, type Spread, type Tables } from './model.ts'

/** data/checks.json: from Riot's own champion data. */
export interface ChecksFile {
  format: 1; source: string; patch: string
  tank: string[]                       // Riot's Tank tag
  control: Record<string, number>      // abilities that stun, root, knock up and so on
  cut: { role: number; control: number; lane: number }
}
/** What the Advisor already works out, so both always agree. */
export interface ChecksInput {
  m: Tables; slope: number; mix: number[]; barely: number; proficiency: boolean
  name: (id: string) => string
  locked: (st: DraftState) => Ally[]
  foes: (st: DraftState) => Spread[]
  own: (st: DraftState, role: Role, champion: string) => Own | null
  known: (st: DraftState, role: Role) => boolean        // enough of this player's games to call a champion new to them
  tank: (champion: string) => boolean
  share: (us: Ally[]) => number                         // magic share of the damage
  picks: (st: DraftState, role: Role) => PickAdvice[]   // the player's own champions, best first
}
/** Champions in before a missing front line or missing control is a warning. Damage can be judged one earlier. */
const NEARLY = 4, SOME = 3
const MAX_FIX = 5

export function createChecks(file: ChecksFile, d: ChecksInput): (st: DraftState) => Check[] {
  const { m, cut } = { m: d.m, cut: file.cut }, points = (x: number) => Math.round(x * 10) / 10 || 0, pt = (x: number) => points(25 * d.slope * x)
  const spoken = (r: Role) => ROLE_LABEL[r].toLowerCase()
  const control = (us: string[]) => us.reduce((x, c) => x + (file.control[c] ?? 0), 0)
  const usual = (champion: string, role: Role) => {
    const rows = m.t.byChampion.get(champion) ?? [], all = rows.reduce((x, r) => x + r.games30, 0)
    return all ? (rows.find((r) => r.role === role)?.games30 ?? 0) / all : null
  }

  return (st) => {
    const us = d.locked(st), ids = ROLES.flatMap((r) => st.ourPicks[r] ?? []), seats = ROLES.flatMap((role) => { const c = st.ourPicks[role]; return c ? [{ role, c }] : [] })
    const check = (id: CheckId, state: Check['state'], text: string, role: Role | null = null, p: number | null = null, fix: string[] = []): Check => ({ id, state, role, text, points: p, fix })
    /** A warning for each seat with a problem, or else one line for the whole team. */
    const perSeat = (bad: Check[], id: CheckId, state: 'ok' | 'open', text: string) => (bad.length ? bad : [check(id, state, text)])

    let list: PickAdvice[] | undefined
    const options = () => (list ??= ROLES.filter((r) => !st.ourPicks[r]).flatMap((r) => d.picks(st, r).map((p, i) => ({ p, i }))).sort((a, b) => a.i - b.i || (b.p.estimate?.win ?? 0) - (a.p.estimate?.win ?? 0)).map((x) => x.p))
    const solve = (good: (p: PickAdvice) => boolean) => (ids.length < SOME ? [] : [...new Set(options().filter(good).map((p) => p.champion))].slice(0, MAX_FIX))

    // Comfort. Under `barely` games is where practice() starts to cost a full point.
    const fresh = seats.flatMap(({ role, c }) => { const o = d.own(st, role, c); return d.known(st, role) && o && o.games < d.barely ? [check('comfort', 'warn', `${st.players[role].name} has ${o.games ? `only ${o.games} game${o.games === 1 ? '' : 's'}` : 'no games'} on ${d.name(c)} ${spoken(role)}.`, role, d.proficiency ? practice(o.games) : null)] : [] })
    const blank = seats.filter(({ role, c }) => !d.known(st, role) || !d.own(st, role, c))
    const comfort = perSeat(fresh, 'comfort', seats.length && !blank.length ? 'ok' : 'open', !seats.length ? 'No champions picked yet.' : blank.length ? `We don't have enough games for ${[...new Set(blank.map((x) => st.players[x.role].name || 'one of us'))].join(' and ')} to tell.` : 'Everyone has played their champion before.')

    const odd = seats.flatMap(({ role, c }) => { const s = usual(c, role), cost = -SECOND_ROLE[ROLES.indexOf(role)] * 25; return s !== null && s < cut.role ? [check('role', 'warn', s ? `${d.name(c)} is rarely played ${spoken(role)}.` : `${d.name(c)} is almost never played ${spoken(role)}, so there's no data for a win chance.`, role, cost && m.t.byChampion.get(c)?.some((x) => x.role === role) ? points(cost) : null)] : [] })
    const roles = perSeat(odd, 'role', seats.length ? 'ok' : 'open', seats.length ? 'Every champion is in a role it is played in.' : 'No champions picked yet.')

    const rows = (x: Ally[]) => x.map((a) => ({ row: a.row, weight: 1 })), even = (x: Ally[]) => { const s = d.share(x); return s >= d.mix[0] && s <= d.mix[1] }
    const magic = d.share(us) > d.mix[1]
    const damage = us.length < SOME ? check('damage', 'open', 'Too early to tell our damage mix.')
      : even(us) ? check('damage', 'ok', 'A good mix of physical and magic damage.')
      : check('damage', 'warn', `Most of our damage is ${magic ? 'magic' : 'physical'}.`, null, pt(lopsided(m, rows(us))), solve((p) => { const next = d.locked({ ...st, ourPicks: { ...st.ourPicks, [p.role]: p.champion } }); return next.length > us.length && even(next) }))

    const front = ids.some(d.tank) ? check('front', 'ok', 'We have a front line.')
      : check('front', ids.length < NEARLY ? 'open' : 'warn', ids.length < NEARLY ? 'No front line yet.' : 'We have no front line.', null, null, solve((p) => d.tank(p.champion)))

    const stops = control(ids), unread = ids.some((c) => file.control[c] === undefined)
    const hold = stops > cut.control ? check('control', 'ok', 'We have enough ways to stop them moving.')
      : check('control', ids.length < NEARLY || unread ? 'open' : 'warn', ids.length < NEARLY || unread ? 'Few ways to stop them moving yet.' : 'We have few ways to stop them moving.', null, null, solve((p) => stops + (file.control[p.champion] ?? 0) > cut.control))

    // Lanes: only once we know who they face, at least more likely than not.
    const foes = d.foes(st)
    const lanes = us.flatMap((a) => foes.flatMap((f) => f.rows.filter((r) => r.row.role === a.row.role && r.weight > 0.5).map((r) => ({ a, foe: f.champion, x: pt(into(m, a.row, f).mean) }))))
    const hard = lanes.filter((l) => l.x < cut.lane).map((l) => check('lane', 'warn', `${d.name(l.a.row.champion)} has a hard lane into ${d.name(l.foe)}.`, l.a.row.role, l.x))
    const lane = perSeat(hard, 'lane', lanes.length ? 'ok' : 'open', lanes.length ? 'No hard lanes so far.' : 'No lanes to compare yet.')

    return [...comfort, ...roles, damage, front, hold, ...lane]
  }
}
