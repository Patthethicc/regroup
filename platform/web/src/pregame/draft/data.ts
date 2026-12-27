// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Packs and unpacks the pair records. Works in the browser and in Node.
// For each pair of rows a < b: games of both sides added together, then a's wins added together
// (its own wins plus b's losses), as variable-length numbers. The wins are left out when games is 0.
import { ROLES } from '../engine/types.ts'
import { matchupEdge, synergyEdge, winRate30 } from './score.ts'
import type { DraftData, DraftTables, Row } from './types.ts'

export function packPairs(n: number, get: (a: number, b: number) => [games: number, wins: number]): string {
  const bytes: number[] = []
  const put = (v: number) => { while (v > 127) { bytes.push((v % 128) + 128); v = Math.floor(v / 128) } bytes.push(v) }
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const [g, w] = get(a, b); put(g); if (g) put(w) }
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.slice(i, i + 8192))
  return btoa(text)
}

function unpackPairs(n: number, packed: string, name: string, set: (a: number, b: number, games: number, wins: number) => void) {
  const text = atob(packed)
  let at = 0
  const next = () => {
    let v = 0, unit = 1
    for (;;) {
      if (at >= text.length) throw new Error(`Draft data: the ${name} block ends too early`)
      const c = text.charCodeAt(at++)
      v += (c & 127) * unit
      if (c < 128) return v
      unit *= 128
    }
  }
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const g = next(); if (g) set(a, b, g / 2, next() / 2) }
  if (at !== text.length) throw new Error(`Draft data: the ${name} block is longer than expected`)
}

/** The page and the model read the same file, so it is unpacked once. Nothing changes the tables afterwards. */
const unpacked = new WeakMap<DraftData, DraftTables>()
export function decodeDraft(d: DraftData): DraftTables {
  const had = d && unpacked.get(d)
  if (had) return had
  if (d?.format !== 1) throw new Error('Draft data: unknown format, run node scripts/build-draft.mjs again')
  const { rows: packedRows, matchup, synergy, ...meta } = d
  const rows: Row[] = packedRows.map(([champion, role, wins, games, wins30, games30, damage], index) => ({ index, champion, role: ROLES[role], wins, games, wins30, games30, damage }))
  const n = rows.length
  const wr = rows.map(winRate30)
  const arr = () => new Float32Array(n * n)
  const t: DraftTables = {
    meta, n, rows, byChampion: new Map(),
    matchupGames: arr(), matchupWins: arr(), synergyGames: arr(), synergyWins: arr(),
    // Only the written plans and the text sheet read these two, so they wait until someone asks.
    get matchupEdge() { return edges ??= edgesOf(t.matchupGames, t.matchupWins, matchupEdge, -1) },
    get synergyEdge() { return bonds ??= edgesOf(t.synergyGames, t.synergyWins, synergyEdge, 1) },
  }
  let edges: Float32Array | undefined, bonds: Float32Array | undefined
  const edgesOf = (games: Float32Array, wins: Float32Array, edge: typeof matchupEdge, back: number) => {
    const out = arr()
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const k = a * n + b; if (games[k]) { out[k] = edge(wins[k], games[k], wr[a], wr[b]); out[b * n + a] = back * out[k] } }
    return out
  }
  for (const r of rows) { const l = t.byChampion.get(r.champion); if (l) l.push(r); else t.byChampion.set(r.champion, [r]) }
  unpackPairs(n, matchup, 'matchup', (a, b, g, w) => {
    const ab = a * n + b, ba = b * n + a
    t.matchupGames[ab] = t.matchupGames[ba] = g
    t.matchupWins[ab] = w; t.matchupWins[ba] = g - w
  })
  unpackPairs(n, synergy, 'synergy', (a, b, g, w) => {
    const ab = a * n + b, ba = b * n + a
    t.synergyGames[ab] = t.synergyGames[ba] = g
    t.synergyWins[ab] = t.synergyWins[ba] = w
  })
  unpacked.set(d, t)
  return t
}

export const findRow = (t: DraftTables, champion: string, role: string): Row | undefined => t.byChampion.get(champion)?.find((r) => r.role === role)
