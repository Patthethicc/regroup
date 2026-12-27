// What a screenshot does to the board, once its champions are read. From pre-game-guide's own tests.
import { expect, test } from 'vitest'
import { empty, put, ROLES, seatsFor, toolsFor } from './board.ts'
import { applyShot, toggled, type ShotIcon } from './shot.ts'

const tools = toolsFor({ collected: 0, needed: 1, tables: null, players: {}, drafts: [] }, []), start = empty()
const icon = (id: string | null): ShotIcon => ({ crop: '', id, empty: false, options: [] })
const OURS = ['Jinx', 'Leona', 'Ahri', 'LeeSin', 'Ornn'], THEIRS = ['Yone', 'Thresh', 'Ashe', 'Gwen', 'Viego']

test('ten picks fill the board, each of ours in its usual role, in the order of the picture', () => {
  const b = applyShot(start, { bans: null, picks: { ours: OURS.map(icon), theirs: THEIRS.map(icon) } }, tools)
  expect(b.ours).toEqual({ adc: 'Jinx', support: 'Leona', mid: 'Ahri', jungle: 'LeeSin', top: 'Ornn' })
  expect(b.order).toEqual(['adc', 'support', 'mid', 'jungle', 'top'])
  expect(b.theirs.map((e) => e?.champion)).toEqual(THEIRS)
})
test('never puts two champions in one role', () => {
  for (const five of [['Jinx', 'Ashe', 'Caitlyn', 'Ezreal', 'Jhin'], OURS]) expect(new Set(seatsFor(start, five, tools))).toEqual(new Set(ROLES))
})
test('an icon nobody could read stays open, and the rest keep their places', () => {
  const b = applyShot(start, { bans: null, picks: { ours: [icon('Ahri'), icon(null)], theirs: [icon(null), icon('Thresh')] } }, tools)
  expect(Object.values(b.ours)).toEqual(['Ahri'])
  expect(b.theirs).toEqual([null, { champion: 'Thresh', role: null }, null, null, null])
})
test("a team that isn't in the picture stays, but nobody ends up on both teams, or picked and banned", () => {
  let b = put(put(start, { team: 'ours', seat: 'mid' }, 'Ahri'), { team: 'ours', seat: 'top' }, 'Ornn')
  b = put(b, { team: 'ban', ours: true, i: 0 }, 'Thresh')
  const r = applyShot(b, { bans: null, picks: { ours: [], theirs: ['Ahri', 'Thresh'].map(icon) } }, tools)
  expect(r.ours).toEqual({ top: 'Ornn' }); expect(r.order).toEqual(['top']); expect(r.bans.ours[0]).toBeNull()
})
test('only bans in the picture leaves the picks alone', () => {
  const b = put(start, { team: 'ours', seat: 'mid' }, 'Ahri'), r = applyShot(b, { picks: null, bans: { ours: [icon('Zed'), icon('Ahri')], theirs: [] } }, tools)
  expect(r.ours).toEqual(b.ours); expect(r.bans.ours).toEqual(['Zed', null, null, null, null])
})
test('somebody who corrects two icons to the same champion gets it once', () => {
  const r = applyShot(start, { bans: null, picks: { ours: [icon('Ahri'), icon('Ahri')], theirs: [icon('Zed'), icon('Zed')] } }, tools)
  expect(Object.values(r.ours)).toEqual(['Ahri']); expect(r.theirs.filter(Boolean)).toHaveLength(1)
})
test('a champion taken out leaves its place open, and can be put back', () => {
  const zed = icon('Zed'), out = toggled(zed)
  const r = applyShot(start, { bans: null, picks: { ours: [], theirs: [icon('Yone'), out, icon('Ashe')] } }, tools)
  expect(r.theirs.map((e) => e?.champion ?? null)).toEqual(['Yone', null, 'Ashe', null, null])
  expect(toggled(out)).toEqual(zed)
})
