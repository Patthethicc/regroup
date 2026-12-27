// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Ban and pick options, turn order and the text sheet. No randomness, no clock, no network.
// `gives`, `givesUp` and `reason` never contain a digit, so they are safe to copy into a sheet.
import { patchName } from '../engine/patch.ts'
import { ROLES, ROLE_LABEL, type Player, type Role } from '../engine/types.ts'
import { decodeDraft, findRow } from './data.ts'
import { L, comfort, enemyWeights, matchupInto, physicalShare, rowChance, s, scoreDraft, synergyWith, winRate30, type AllyIn } from './score.ts'
import type { AssignedEnemy, BanOption, CurrentTurn, DraftData, DraftFormat, DraftModel, DraftPlayer, DraftState, DraftTables, EnemyPick, MatchupView, PickOption, RoleSwap, Row, TurnSlot } from './types.ts'
import { USUAL_ROLE } from './usual-roles.ts'

export const NO_NUMBERS = 'There are no draft numbers on this page yet, so it shows each player\'s champions and records only.'
export const NO_BANS = 'Ban options need the draft numbers, which are missing. You can still type in your own bans.'
export const DRAFT_NOTE = 'For practice and review between games, never during champion select or a match.'

/** Build this once and pass it to every function below. `data` is data/draft.json, or null when it is missing. */
export function createModel(data: DraftData | null, champions: Record<string, { name: string }>, format: DraftFormat): DraftModel {
  return { data: data ? decodeDraft(data) : null, names: Object.fromEntries(Object.entries(champions).map(([id, c]) => [id, c.name])), format }
}

/** The line that must be on the tab: patch, date and source, and a warning when the data is behind Data Dragon. */
export function draftStatus(m: DraftModel, ddragonVersion?: string): { text: string; warning: string | null } {
  if (!m.data) return { text: NO_NUMBERS, warning: null }
  const { patch, date, source } = m.data.meta
  const num = (p: string) => { const [a, b] = p.split('.').map(Number); return a * 1000 + b }
  const live = ddragonVersion ? patchName(ddragonVersion) : patch
  return {
    text: `${source}. Patch ${patch}, data from ${date.slice(0, 10)}.`,
    warning: num(patch) < num(live) ? `These draft numbers are from patch ${patch}, but the live patch is ${live}. Ask Claude to refresh them.` : null,
  }
}

// ---------- state helpers ----------
const playerFor = (p: Player, role: Role): DraftPlayer => ({ playerId: p.id, name: p.short || p.name, pool: p.roles[role] ?? [], records: p.records, flex: p.roles })

/** A fresh draft. `choice` names a player id or a typed-in sub per role; the rest is filled by who usually plays it. */
export function newState(players: Player[], side: 'blue' | 'red', choice: Partial<Record<Role, string | DraftPlayer>> = {}): DraftState {
  const used = new Set(Object.values(choice).map((c) => (typeof c === 'string' ? c : c.playerId)))
  const out: Partial<Record<Role, DraftPlayer>> = {}
  const seat = (role: Role, p?: Player) => { if (p) { used.add(p.id); out[role] = playerFor(p, role) } }
  for (const role of ROLES) { const c = choice[role]; if (typeof c === 'string') seat(role, players.find((x) => x.id === c)); else if (c) out[role] = c }
  for (const role of ROLES) if (!out[role]) seat(role, players.find((x) => x.usual === role && !used.has(x.id)))
  for (const role of ROLES) if (!out[role]) seat(role, players.find((x) => x.roles[role]?.length && !used.has(x.id)))
  const full = Object.fromEntries(ROLES.map((r) => [r, out[r] ?? { playerId: null, name: `Sub ${ROLE_LABEL[r]}`, pool: [] }])) as Record<Role, DraftPlayer>
  return { side, players: full, declared: {}, bans: [], ourPicks: {}, theirPicks: [] }
}

const enemies = (st: DraftState): EnemyPick[] => st.theirPicks.map((e) => (typeof e === 'string' ? { champion: e } : e)).filter((e) => e.champion)
const nameOf = (m: DraftModel, id: string) => m.names[id] ?? id
const recordOf = (p: DraftPlayer, champion: string, role: Role) => { const r = p.records?.find((x) => x.champion === champion && x.role === role); return { wins: r?.wins ?? 0, losses: r?.losses ?? 0 } }
const picked = (st: DraftState) => ROLES.flatMap((role) => (st.ourPicks[role] ? [{ role, champion: st.ourPicks[role]! }] : []))
const ally = (st: DraftState, role: Role, champion: string): AllyIn => ({ champion, role, ...recordOf(st.players[role], champion, role) })
const whose = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`)
const list = (words: string[], last = 'and') => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`)

// ---------- turns ----------
export function turnOrder(format: DraftFormat, side: 'blue' | 'red'): TurnSlot[] {
  return format.pickOrder.map((code, index) => {
    const m = /^([BR])([1-5])$/.exec(code)
    if (!m) throw new Error(`format.json: "${code}" is not a turn such as B1 or R3`)
    const s = m[1] === 'B' ? 'blue' : 'red'
    return { index, code, side: s, ours: s === side, number: Number(m[2]) }
  })
}

export function currentTurn(st: DraftState, m: DraftModel): CurrentTurn {
  const f = m.format, ours = picked(st).length, theirs = enemies(st).length
  const base = { slot: null, role: null, early: theirs <= 2 }
  const stage = st.stage ?? (ours + theirs || st.bans.length >= f.bansPerPlayer * 10 ? 'pick' : st.bans.length ? 'ban' : 'declare')
  if (stage === 'declare') return { ...base, kind: 'declare', ours: true, seconds: f.declareSeconds, question: 'What does everyone hope to play?' }
  if (stage === 'ban') return { ...base, kind: 'ban', ours: true, seconds: f.banSeconds, question: 'Which champions do you ban?' }
  let a = ours, b = theirs
  const slot = turnOrder(f, st.side).find((t) => (t.ours ? a-- <= 0 : b-- <= 0))
  if (!slot) return { ...base, kind: 'done', ours: false, seconds: f.finalSeconds, question: 'The draft is complete. Open the five plans.' }
  if (!slot.ours) return { ...base, kind: 'pick', ours: false, slot, seconds: f.pickSeconds, question: 'What does the enemy team pick?' }
  const order = [...(st.pickOrder ?? []), ...ROLES]
  const role = order.find((r) => !st.ourPicks[r]) ?? null
  return { ...base, kind: 'pick', ours: true, slot, role, seconds: f.pickSeconds, question: role ? `${st.players[role].name}, pick your ${{ top: 'top laner', jungle: 'jungler', mid: 'mid laner', adc: 'bot laner', support: 'support' }[role]}` : 'Pick a champion' }
}

// ---------- enemy roles ----------
/** How much of a champion's games are in this role, from 0 to 1. */
export function roleShare(m: DraftModel, champion: string, role: Role): number {
  const rows = m.data?.byChampion.get(champion)
  if (!rows) return USUAL_ROLE[champion] ? (USUAL_ROLE[champion] === role ? 0.7 : 0.05) : 0.2
  return (rows.find((r) => r.role === role)?.games30 ?? 0) / rows.reduce((x, r) => x + r.games30, 0)
}
/** The most likely way to give these champions one role each. Roles that were set stay. Also fills in roles for ten typed champions. */
export function assignEnemyRoles(theirPicks: (string | EnemyPick)[], m: DraftModel): AssignedEnemy[] {
  const picks = theirPicks.map((e) => (typeof e === 'string' ? { champion: e, role: null } : e)).slice(0, 5)
  const share = (champion: string, role: Role) => roleShare(m, champion, role)
  const fixed = new Set(picks.map((e) => e.role).filter(Boolean))
  let best: Role[] = [], bestValue = -Infinity
  const walk = (i: number, chosen: Role[], value: number) => {
    if (i === picks.length) { if (value > bestValue + 1e-12) { bestValue = value; best = chosen } return }
    const set = picks[i].role
    for (const role of set ? [set] : ROLES) {
      if (!set && (fixed.has(role) || chosen.includes(role))) continue
      walk(i + 1, [...chosen, role], value + (set ? 0 : Math.log(share(picks[i].champion, role) + 1e-6)))
    }
  }
  walk(0, [], 0)
  return picks.map((e, i) => ({ champion: e.champion, role: best[i], sure: Boolean(e.role) || (Boolean(m.data?.byChampion.has(e.champion)) && share(e.champion, best[i]) >= 0.8) }))
}

// ---------- bans ----------
/** Five bans in alphabetical order, or an empty list when there is no draft data (show NO_BANS). */
export function banOptions(st: DraftState, m: DraftModel): BanOption[] {
  const t = m.data
  if (!t) return []
  const gone = new Set([...st.bans, ...Object.values(st.declared), ...Object.values(st.ourPicks), ...enemies(st).map((e) => e.champion)])
  const banned = new Set([...st.bans, ...enemies(st).map((e) => e.champion)])
  // What each of our roles brings: the pick, else the declared champion, else the whole pool.
  const own = ROLES.map((role) => {
    const one = st.ourPicks[role] ?? st.declared[role]
    const ids = one ? [one] : st.players[role].pool.filter((c) => !banned.has(c))
    return { role, one, rows: ids.map((c) => findRow(t, c, role)).filter((r): r is Row => Boolean(r)) }
  }).filter((o) => o.rows.length)
  const found: (BanOption & { value: number })[] = []
  for (const [champion, rows] of t.byChampion) {
    if (gone.has(champion)) continue
    let value = 0, top = -Infinity, option: BanOption | null = null
    const often = rows.reduce((x, r) => x + r.games30, 0) / Math.max(1, t.meta.matches30)
    for (const row of rows) {
      const rate = row.games30 / Math.max(1, 2 * t.meta.matches30)      // chance that one given team has it in this role
      const strong = L(rowChance(row))
      const into = own.map((o) => ({ o, loss: o.rows.reduce((x, a) => x - t.matchupEdge[a.index * t.n + row.index], 0) / o.rows.length }))
      const matchup = into.reduce((x, i) => x + i.loss, 0)
      const gain = rate * (50 - s(-strong - matchup) * 100)
      value += gain
      if (gain <= top) continue
      top = gain
      const worst = into.filter((i) => i.loss > 0.05).sort((a, b) => b.loss - a.loss).slice(0, 2)
      const who = worst.map(({ o }) => (o.one ? nameOf(m, o.one) : `${whose(st.players[o.role].name)} champions`))
      const reasons = [often >= 0.1 ? 'You will meet it often.' : often >= 0.04 ? 'You will meet it now and then.' : 'You will not meet it often, but it hurts when you do.']
      if (who.length) reasons.push(`It is hard for ${list(who)}.`)
      if (strong > matchup || !who.length) reasons.push('It does well in general right now.')
      option = { champion, role: row.role, reason: reasons.join(' '), gainPoints: 0, gainText: '' }
    }
    if (!option || value <= 0) continue
    const users = ROLES.filter((r) => !st.ourPicks[r] && !st.declared[r] && st.players[r].pool.includes(champion)).map((r) => st.players[r].name)
    if (users.length) option.reason += ` Banning it also takes it away from ${list(users)}.`
    found.push({ ...option, value })
  }
  return found.sort((a, b) => b.value - a.value || (a.champion < b.champion ? -1 : 1)).slice(0, 5).map(({ value, ...o }) => {
    const gainPoints = Math.round(value * 100) / 100
    return { ...o, gainPoints, gainText: value < 0.05 ? 'Very small gain: less than 0.1 points of draft score' : `${value < 1 ? 'Small gain' : 'Gain'}: about ${value.toFixed(1)} points of draft score` }
  }).sort((a, b) => nameOf(m, a.champion).localeCompare(nameOf(m, b.champion), 'en'))
}

// ---------- picks ----------
interface Line { players: Record<Role, DraftPlayer>; picks: Partial<Record<Role, string>>; role: Role; swaps: RoleSwap[] }

/** Every way our five can share the roles from their own champions. The first one is the way they stand now. */
function lineups(st: DraftState, asked: Role, free: (c: string, from: Role) => boolean): Line[] {
  const others: Partial<Record<Role, string>> = { ...st.ourPicks }
  delete others[asked]
  const out: Line[] = [{ players: st.players, picks: others, role: asked, swaps: [] }]
  const can = (from: Role, to: Role) => {
    if (from === to) return true
    const pool = st.players[from].flex?.[to] ?? []
    const locked = from === asked ? undefined : st.ourPicks[from]
    return locked ? pool.includes(locked) : pool.some((c) => free(c, from))
  }
  const walk = (i: number, to: Role[]) => {
    if (i === 5) {
      const swaps = ROLES.flatMap((from, k) => (to[k] === from ? [] : [{ player: st.players[from].name, from, to: to[k] }]))
      if (!swaps.length) return
      const players = {} as Record<Role, DraftPlayer>, picks: Partial<Record<Role, string>> = {}
      ROLES.forEach((from, k) => {
        const p = st.players[from]
        players[to[k]] = from === to[k] ? p : { ...p, pool: p.flex?.[to[k]] ?? [] }
        if (others[from]) picks[to[k]] = others[from]
      })
      out.push({ players, picks, role: to[ROLES.indexOf(asked)], swaps })
      return
    }
    for (const r of ROLES) if (!to.includes(r) && can(ROLES[i], r)) walk(i + 1, [...to, r])
  }
  walk(0, [])
  return out
}

/** The worst tenth of lane matchups, counted by how often each opponent is played. */
function badLane(t: DraftTables, m: DraftModel, row: Row, gone: Set<string>): PickOption['badLane'] {
  const foes = t.rows.filter((r) => r.role === row.role && r.champion !== row.champion && !gone.has(r.champion) && r.games30)
    .map((r) => ({ r, p: headToHead(t, row, r) })).sort((a, b) => a.p - b.p || a.r.index - b.r.index)
  const tenth = foes.reduce((x, f) => x + f.r.games30, 0) / 10
  if (!tenth) return null
  let left = tenth, sum = 0
  const tail: Row[] = []
  for (const f of foes) {
    const w = Math.min(left, f.r.games30)
    sum += w * f.p; left -= w
    tail.push(f.r)
    if (left <= 1e-9) break
  }
  // Name the ones people actually play, not the rarest.
  const champions = tail.sort((a, b) => b.games30 - a.games30 || a.index - b.index).slice(0, 3).map((r) => nameOf(m, r.champion))
  return { winRate: (sum / tenth) * 100, champions }
}
const headToHead = (t: DraftTables, a: Row, b: Row) => s(L(winRate30(a)) - L(winRate30(b)) + t.matchupEdge[a.index * t.n + b.index])

interface Candidate { option: PickOption; games: number; parts: { champion: number; synergy: number; comfort: number; matchup: number } | null; friend: [string, string]; foe: [string, string] }

/**
 * Three to five options from this player's champions, in alphabetical order (fewer only when fewer are left).
 * Works for `role` even if a pick is already there, so a pick can be changed.
 */
export function pickOptions(st: DraftState, role: Role, m: DraftModel): PickOption[] {
  const t = m.data, them = enemies(st), mine = st.declared[role]
  const taken = new Set([...st.bans, ...them.map((e) => e.champion), ...ROLES.filter((r) => r !== role).map((r) => st.ourPicks[r])])
  const free = (c: string, from: Role) => !taken.has(c) && !ROLES.some((r) => r !== from && st.declared[r] === c && !st.ourPicks[r])
  const weights = t ? enemyWeights(t, them) : []
  const early = them.length <= 2
  const best = new Map<string, Candidate>()

  for (const line of lineups(st, role, free)) {
    const player = line.players[line.role]
    const team = ROLES.flatMap((r) => (line.picks[r] ? [{ champion: line.picks[r]!, role: r, ...recordOf(line.players[r], line.picks[r]!, r) }] : []))
    for (const champion of new Set(player.pool)) {
      if (!free(champion, role)) continue
      const rec = recordOf(player, champion, line.role), games = rec.wins + rec.losses
      const row = t ? findRow(t, champion, line.role) : undefined
      const option: PickOption = {
        champion, role: line.role, swaps: line.swaps, score: null, matchups: [], bestMatchup: null, worstMatchup: null, badLane: null, physicalShare: null, gives: '', givesUp: '',
        record: { ...rec, text: games ? `${rec.wins} won, ${rec.losses} lost` : 'No games recorded yet' }, declared: champion === mine, noNumbers: !row,
      }
      const c: Candidate = { option, games, parts: null, friend: ['', ''], foe: ['', ''] }
      if (t && row) {
        const all = [...team, { champion, role: line.role, ...rec }]
        option.score = scoreDraft(t, all, them).score
        option.physicalShare = physicalShare(t, all)
        option.matchups = them.flatMap((e, i): MatchupView[] => (weights[i].length ? [{
          champion: e.champion,
          winRate: 100 * weights[i].reduce((x, w) => x + w.weight * headToHead(t, row, w.row), 0),
          games: Math.round(weights[i].reduce((x, w) => x + w.weight * t.matchupGames[row.index * t.n + w.row.index], 0)),
        }] : [])).sort((a, b) => b.winRate - a.winRate)
        option.bestMatchup = option.matchups[0] ?? null
        option.worstMatchup = option.matchups.at(-1) ?? null
        if (early) option.badLane = badLane(t, m, row, new Set([...taken, champion].filter((x): x is string => Boolean(x))))
        const extremes = (xs: [string, number][]): [string, string] => { const o = xs.sort((a, b) => b[1] - a[1]); return [o[0]?.[0] ?? '', o.at(-1)?.[0] ?? ''] }
        const syn = team.flatMap((a): [string, number][] => { const r = findRow(t, a.champion, a.role); return r ? [[a.champion, synergyWith(t, row, r)]] : [] })
        const mat = them.map((e, i): [string, number] => [e.champion, matchupInto(t, row, weights[i])])
        const sum = (xs: [string, number][]) => xs.reduce((x, y) => x + y[1], 0)
        c.parts = { champion: L(rowChance(row)), synergy: sum(syn), comfort: comfort(rec.wins, rec.losses, rowChance(row)), matchup: sum(mat) }
        c.friend = extremes(syn); c.foe = extremes(mat)
      }
      const old = best.get(champion)
      if (!old || (old.option.score === null && option.score !== null) || (option.score ?? -1) > (old.option.score ?? -1) + 1e-9) best.set(champion, c)
    }
  }

  const order = [...best.values()].sort((a, b) => Number(b.option.declared) - Number(a.option.declared)
    || (b.option.score ?? -1) - (a.option.score ?? -1) || b.games - a.games || (a.option.champion < b.option.champion ? -1 : 1))
  const shown = order.slice(0, 5)
  describe(shown, st, role, m)
  return shown.map((c) => c.option).sort((a, b) => nameOf(m, a.champion).localeCompare(nameOf(m, b.champion), 'en'))
}

/** Plain sentences on what stands out against the other options shown. */
function describe(cs: Candidate[], st: DraftState, role: Role, m: DraftModel) {
  const known = cs.filter((c) => c.parts), who = st.players[role].name
  const keys = ['champion', 'synergy', 'comfort', 'matchup'] as const
  const mean = Object.fromEntries(keys.map((k) => [k, known.length > 1 ? known.reduce((x, c) => x + c.parts![k], 0) / known.length : 0])) as Record<(typeof keys)[number], number>
  // The card shows win figures, so only talk about matchups when those figures say the same.
  const average = (c: Candidate) => c.option.matchups.reduce((x, v) => x + v.winRate, 0) / Math.max(1, c.option.matchups.length)
  const usual = known.length ? known.reduce((x, c) => x + average(c), 0) / known.length : 0
  for (const c of cs) {
    const o = c.option, { wins, losses } = o.record
    const noGames = `${who} has no recorded games with it.`
    if (!c.parts) {
      o.gives = !c.games ? `It is one of ${whose(who)} champions.` : wins > losses ? `${who} has won more than lost with it.` : `${who} has played it before.`
      o.givesUp = !c.games ? noGames : wins < losses ? `${who} has lost more than won with it.` : c.games < 20 ? 'The record is short, so it does not say much.' : 'Nothing stands out from the record.'
      continue
    }
    const diff = keys.map((k) => ({ k, d: c.parts![k] - mean[k] })).filter((x) => x.k !== 'matchup' || x.d * (average(c) - usual) > 0).sort((a, b) => b.d - a.d)
    const up = diff[0], down = diff.at(-1)!
    o.gives = up.d < 0.005 ? 'Nothing speaks strongly for it over the other options.' : {
      champion: 'It does well in general right now.', synergy: `It goes well with ${nameOf(m, c.friend[0])}.`,
      comfort: c.games ? `${whose(who)} recorded games with it went well.` : `It is one of ${whose(who)} champions.`, matchup: `Its matchups so far are easier than those of the other options.`,
    }[up.k]
    o.givesUp = down.d > -0.005 ? (c.games ? 'It gives up little next to the other options.' : noGames) : {
      champion: 'It does less well in general than the other options.', synergy: `It fits less well with ${nameOf(m, c.friend[1])}.`,
      comfort: c.games ? `${whose(who)} recorded games with it went less well.` : noGames, matchup: `Its matchups so far are harder than those of the other options.`,
    }[down.k]
    if (picked(st).filter((p) => p.role !== role).length >= 2 && o.physicalShare !== null) {
      if (o.physicalShare >= 0.8) o.givesUp += ' Nearly all our damage would be physical, so enemies can buy armor against all of us.'
      else if (o.physicalShare <= 0.2) o.givesUp += ' Nearly all our damage would be magic, so enemies can buy magic resist against all of us.'
    }
  }
}

// ---------- score of the draft so far ----------
/** Draft score of what is on the board, 50 is even. Null without draft data. Call it a draft score, never a win chance. */
export function boardScore(st: DraftState, m: DraftModel): number | null {
  return m.data ? scoreDraft(m.data, picked(st).map((p) => ally(st, p.role, p.champion)), enemies(st)).score : null
}

// ---------- sheet for team chat ----------
/** Plain text for the team chat: champions, order and reasons in words. No draft numbers and no records. */
export function draftSheetText(input: DraftState | Player[], m: DraftModel): string {
  const st = Array.isArray(input) ? newState(input, 'blue') : input
  const n = (c: string) => nameOf(m, c), out: string[] = ['BAN AND PICK SHEET', 'To read before we queue, not during champion select.', '']
  if (!Array.isArray(input)) out.push(`Side: ${st.side}`, '')
  const bans = st.bans.length ? [] : banOptions(st, m)
  if (st.bans.length) out.push('BANNED', ...[...new Set(st.bans)].map((c) => `- ${n(c)}`), '')
  else if (bans.length) out.push('BANS TO CHOOSE FROM (in alphabetical order)', ...bans.map((b) => `- ${n(b.champion)} (${ROLE_LABEL[b.role]}): ${b.reason}`), '')
  out.push('OUR PICKS, IN ORDER')
  const order = [...new Set([...(st.pickOrder ?? []), ...ROLES])]
  order.forEach((role, i) => {
    const p = st.players[role], pick = st.ourPicks[role]
    out.push(`${i + 1}. ${p.name}, ${ROLE_LABEL[role]}: ${pick ? n(pick) : 'choose one'}`)
    if (pick) return
    const options = pickOptions(st, role, m).filter((o) => o.role === role)
    if (!options.length) out.push('   No champions listed yet.')
    for (const o of options) out.push(`   - ${n(o.champion)}${o.declared ? ' (declared)' : ''}${o.noNumbers ? '' : `: ${o.gives} ${o.givesUp}`}`)
  })
  const them = enemies(st)
  if (them.length) out.push('', 'THEIR PICKS', ...assignEnemyRoles(them, m).map((e) => `- ${n(e.champion)} (${e.sure ? '' : 'probably '}${ROLE_LABEL[e.role]})`))
  if (Array.isArray(input)) {
    const inUse = new Set(ROLES.map((r) => st.players[r].playerId))
    const subs = input.filter((p) => !inUse.has(p.id))
    if (subs.length) out.push('', 'ALSO ON THE TEAM', ...subs.map((p) => `- ${p.short || p.name}: ${ROLES.filter((r) => p.roles[r]?.length).map((r) => `${ROLE_LABEL[r]} ${list(p.roles[r]!.map(n), 'or')}`).join('; ')}`))
  }
  return out.join('\n')
}
