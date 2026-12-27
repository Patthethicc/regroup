// Made-up champion numbers in the server's shape: six champions a role, all even but for what is asked.
import { packPairs } from './pregame/draft/data.ts'

export const POOLS = [['Ornn', 'Jax', 'Garen', 'Fiora', 'Shen', 'Camille'], ['Vi', 'LeeSin', 'Sejuani', 'Amumu', 'Elise', 'Khazix'], ['Ahri', 'Syndra', 'Orianna', 'Zed', 'Annie', 'Yone'], ['Jinx', 'Ashe', 'Caitlyn', 'Jhin', 'Kaisa', 'Ezreal'], ['Leona', 'Thresh', 'Lulu', 'Nautilus', 'Janna', 'Braum']]
export function madeUpTables(strong: Record<string, number> = {}, beats: Record<string, number> = {}) {
  const rows = POOLS.flatMap((p, role) => p.map((c) => [c, role, 1000 * (strong[c] ?? 0.5), 1000, 5000 * (strong[c] ?? 0.5), 5000, role === 2 || role === 4 ? [2, 8, 1] : [8, 2, 1]]))
  const id = (i: number) => rows[i]![0] as string
  // A strong champion wins its matchups and pairs more too, unless told otherwise.
  const edge = (i: number) => { const p = strong[id(i)] ?? 0.5; return Math.log(p / (1 - p)) }, wins = (x: number) => 1 / (1 + Math.exp(-x))
  return {
    format: 1, source: 'made up', patch: '16.24', version: '16.24.1', date: '', date30: '', cutoff: '', matches30: 25000, rows,
    matchup: packPairs(rows.length, (a: number, b: number) => [2000, Math.round(2000 * (beats[`${id(a)} ${id(b)}`] ?? 1 - (beats[`${id(b)} ${id(a)}`] ?? wins(edge(b) - edge(a)))))]),
    synergy: packPairs(rows.length, (a: number, b: number) => [2000, Math.round(2000 * wins(edge(a) + edge(b)))]),
  }
}
