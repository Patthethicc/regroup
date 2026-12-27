// How well the draft model calls games it hasn't seen. See api/src/synergy/backtest.py.
import fs from 'node:fs'
import { empty, ROLES, toolsFor, type Board } from '../src/board.ts'

const { learned, tables, games } = JSON.parse(fs.readFileSync(process.argv[2]!, 'utf8')) as { learned: number; tables: unknown; games: [boolean, string[]][] }
const t = toolsFor({ collected: learned, needed: 0, tables, players: {}, drafts: [] }, [])
const rows = games.flatMap(([won, c]) => {
  const board: Board = { ...empty(), order: [...ROLES], ours: Object.fromEntries(ROLES.map((r, i) => [r, c[i]!])), theirs: ROLES.map((role, i) => ({ champion: c[i + 5]!, role })) }
  const win = t.advisor!.overview(t.state(board), 'next').team?.win
  return win === undefined ? [] : [{ won, p: win / 100 }]
})
if (!rows.length) { console.log('Not enough games yet.'); process.exit() }
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length, blue = mean(rows.map((r) => +r.won))
// The side is judged apart: moving every chance by the same amount in log-odds until the average is right.
const logit = (p: number) => Math.log(p / (1 - p)), sig = (x: number) => 1 / (1 + Math.exp(-x))
let shift = 0
for (let i = 0; i < 50; i++) shift += 4 * (blue - mean(rows.map((r) => sig(logit(r.p) + shift))))
const loss = (p: number, won: boolean) => -Math.log(won ? p : 1 - p)
const gain = rows.map((r) => loss(blue, r.won) - loss(sig(logit(r.p) + shift), r.won)), sd = Math.sqrt(mean(gain.map((g) => (g - mean(gain)) ** 2)) / rows.length)
console.log(`Learned from ${learned} games, asked about ${rows.length} (${games.length - rows.length} had a champion too rare to judge).`)
console.log(`Blue won ${(100 * blue).toFixed(1)}%. The model expected ${(100 * mean(rows.map((r) => r.p))).toFixed(1)}%.`)
console.log(`Right side called: ${(100 * mean(rows.map((r) => +((sig(logit(r.p) + shift) > 0.5) === r.won)))).toFixed(1)}%, against ${(100 * Math.max(blue, 1 - blue)).toFixed(1)}% for always naming the better side.`)
console.log(`Log loss saved by looking at the champions: ${mean(gain).toFixed(4)}, give or take ${(1.96 * sd).toFixed(4)}. Above zero is better.`)
