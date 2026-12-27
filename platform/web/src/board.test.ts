import { expect, test } from 'vitest'
import type { Member } from './api.ts'
import { empty, lineup, nextBan, phaseAfter, put, seatPlayer, sequence, setEnemySeat, swap, taken, toolsFor, turn } from './board.ts'
import { madeUpTables } from './draft.fixture.ts'

const kai = { id: 'k', name: 'Kai' } as Member, rin = { id: 'r', name: 'Rin' } as Member
const played = (champion: string, role: 'top' | 'mid', games: number, wins: number) => ({ champion, role, games, wins, last: '2026-12-01' })
const page = (tables: unknown) => ({ collected: 5000, needed: 3000, tables, drafts: [], players: { k: [played('Garen', 'top', 9, 5), played('Fiora', 'top', 3, 1)], r: [played('Ahri', 'mid', 12, 6)] } })
const fill = (ours: string[], theirs: string[], side: 'blue' | 'red' = 'blue') => {
  let b = { ...empty(), side }
  ours.forEach((c, i) => { b = put(b, { team: 'ours', seat: (['top', 'jungle', 'mid', 'adc', 'support'] as const)[i]! }, c) })
  theirs.forEach((c, i) => { b = put(b, { team: 'theirs', i }, c) })
  return b
}

test('follows the pick order: one, two, two, two, two, one', () => {
  const t = toolsFor(page(null), [kai, rin]), turns = []
  let b = empty()
  const ours = ['Ornn', 'Vi', 'Ahri', 'Jinx', 'Leona'], theirs = ['Jax', 'LeeSin', 'Zed', 'Ashe', 'Lulu'], seats = ['top', 'jungle', 'mid', 'adc', 'support'] as const
  for (let i = 0, us = 0, they = 0; i < 10; i++) {
    const now = turn(b, t)!
    turns.push(now.ours ? 'B' : 'R')
    b = now.ours ? put(b, { team: 'ours', seat: seats[us]! }, ours[us++]!) : put(b, { team: 'theirs', i: they }, theirs[they++]!)
  }
  expect(turns.join('')).toBe('BRRBBRRBBR')
  expect(turn(b, t)).toBeNull()
})

test('a champion is only taken where it matters', () => {
  let b = put(fill(['Ornn'], ['Jax']), { team: 'ban', ours: true, i: 0 }, 'Ahri')
  expect([...taken(b, { team: 'ours', seat: 'mid' })].sort()).toEqual(['Ahri', 'Jax', 'Ornn'])
  expect(taken(b, { team: 'ban', ours: false, i: 0 }).has('Ahri')).toBe(false) // both teams may ban it
  expect(taken(b, { team: 'ours', seat: 'top' }).has('Ornn')).toBe(false) // it's in this very slot
  for (let i = 1; i < 5; i++) b = put(b, { team: 'ban', ours: true, i }, 'Zed')
  expect(nextBan(b)).toEqual({ team: 'ban', ours: false, i: 0 })
})

test('champions swap seats, people swap seats, and enemies share no role', () => {
  let b = swap(fill(['Ornn', 'Vi'], ['Jax', 'Zed']), 'top', 'mid')
  expect([b.ours, b.order]).toEqual([{ mid: 'Ornn', jungle: 'Vi' }, ['mid', 'jungle']])
  b = seatPlayer(seatPlayer(seatPlayer(b, 'top', 'k'), 'mid', 'r'), 'mid', 'k')
  expect(b.players).toEqual({ top: 'r', mid: 'k' })
  b = setEnemySeat(setEnemySeat(b, 0, 'top'), 1, 'top')
  expect(b.theirs.slice(0, 2).map((e) => e!.role)).toEqual([null, 'top'])
})

test('seats come from the team, then from what people play', () => {
  const team = { id: 't', name: 'Main', places: { bot: 'k' } }
  expect(lineup([team], [kai, rin], page(null).players)).toEqual({ adc: 'k', mid: 'r' })
  expect(lineup([], [kai, rin], page(null).players)).toEqual({ top: 'k', mid: 'r' })
})

test('the model: even teams differ by side only, and a good matchup helps', () => {
  const five = ['Ornn', 'Vi', 'Ahri', 'Jinx', 'Leona'], foes = ['Jax', 'LeeSin', 'Zed', 'Ashe', 'Lulu']
  const win = (tables: unknown, side: 'blue' | 'red') => { const t = toolsFor(page(tables), [kai, rin]); return t.advisor!.overview(t.state(fill(five, foes, side)), 'next').team!.win }
  expect(win(madeUpTables(), 'blue') + win(madeUpTables(), 'red')).toBeCloseTo(100, 0)
  expect(win(madeUpTables({ Ornn: 0.56 }), 'blue')).toBeGreaterThan(win(madeUpTables(), 'blue') + 2)
  expect(win(madeUpTables({}, { 'Ornn Jax': 0.6 }), 'blue')).toBeGreaterThan(win(madeUpTables(), 'blue') + 1)
})

test('offers what a player plays, best first, and never a banned champion', () => {
  const t = toolsFor(page(madeUpTables({ Shen: 0.56 })), [kai, rin]), b = { ...empty(), players: { top: 'k', mid: 'r' } }
  expect(t.advisor!.picks(t.state(b), 'top', 'pool', 5).map((p) => p.champion)).toEqual(['Garen']) // Fiora has three games
  expect(t.advisor!.picks(t.state(b), 'top', 'meta', 5)[0]!.champion).toBe('Shen')
  const banned = put(b, { team: 'ban', ours: true, i: 0 }, 'Shen')
  expect(t.advisor!.picks(t.state(banned), 'top', 'meta', 9).map((p) => p.champion)).not.toContain('Shen')
})

test('the draft goes from bans to picks, and correcting a ban later does not jump', () => {
  let b = empty()
  for (let i = 0; i < 10; i++) { const n = put(b, nextBan(b)!, `C${i}`); expect(phaseAfter(b, n, 'bans')).toBe(i < 9 ? 'bans' : 'picks'); b = n }
  const picked = put(b, { team: 'ours', seat: 'top' }, 'Ornn'), wrong = put(picked, { team: 'ban', ours: true, i: 0 }, null)
  expect(phaseAfter(picked, wrong, 'bans')).toBe('bans')
  expect(phaseAfter(picked, empty(), 'picks')).toBe('bans')
  expect(phaseAfter(empty(), { ...empty(), side: 'red' }, 'picks')).toBe('picks') // the bans were skipped
  expect(sequence({ ...picked, side: 'red' }).slice(0, 3)).toEqual([{ ours: false, champion: null }, { ours: true, champion: 'Ornn' }, { ours: true, champion: null }])
})
