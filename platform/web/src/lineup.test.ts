import { expect, test } from 'vitest'
import type { Lineups } from './api.ts'
import { betterSeats, mostPlayed, overlap, sit, start } from './lineup.ts'

const seat = (person: string, s: number, games: number, champion = `C${person}`) => ({ person, seat: s, games, wins: 0, champions: [{ champion, champion_name: champion, games, wins: 0 }] })
const d = { seats: [seat('a', 0, 20), seat('b', 1, 20, 'Lux'), seat('c', 2, 9, 'Lux'), seat('d', 3, 20), seat('e', 4, 20), seat('c', 3, 30), seat('d', 2, 8)], fives: [{ people: ['a', 'b', 'c', 'd', 'e'], games: 3, wins: 1 }] } as unknown as Lineups

test('starts with a full team, or else the five who played together most', () => {
  expect(start(d, [{ id: 't', name: 'T', places: { top: 'e', jungle: 'd', mid: 'c', bot: 'b', support: 'a' } }])).toEqual(['e', 'd', 'c', 'b', 'a'])
  expect(new Set(start(d, []))).toEqual(new Set(['a', 'b', 'c', 'd', 'e']))
  expect(start({ ...d, fives: [] }, [])).toEqual([null, null, null, null, null])
})
test('someone who already has a seat trades places', () => {
  expect(sit(['a', 'b', null, null, null], 0, 'b')).toEqual(['b', 'a', null, null, null])
  expect(sit(['a', null, null, null, null], 0, 'z')).toEqual(['z', null, null, null, null])
  expect(sit(['a', null, null, null, null], 0, null)).toEqual([null, null, null, null, null])
})
test('suggests other seats only when they were played clearly more', () => {
  const wrong = ['b', 'a', 'c', 'd', 'e']
  expect(betterSeats(d, wrong)).toEqual(mostPlayed(d, ['a', 'b', 'c', 'd', 'e']))
  expect(betterSeats(d, mostPlayed(d, wrong))).toBeNull()
  expect(betterSeats(d, ['b', 'a', 'c', 'd', null])).toBeNull()
})
test('finds champions two people both need', () => {
  expect(overlap(d, ['a', 'b', 'c', 'd', 'e'])).toEqual([{ name: 'Lux', people: ['b', 'c'] }])
  expect(overlap(d, ['a', 'b', 'd', 'c', 'e'])).toEqual([])
})
