// Win chances from the draft model for many sets of numbers at once. Used by api/tools/power_test.py.
import fs from 'node:fs'
import { empty, ROLES, toolsFor, type Board } from '../src/board.ts'

for (const file of process.argv.slice(2)) {
  const { tables, games } = JSON.parse(fs.readFileSync(file, 'utf8')) as { tables: unknown; games: string[][] }
  const t = toolsFor({ collected: 0, needed: 0, tables, players: {}, drafts: [] }, [])
  const chances = games.map((c) => {
    const board: Board = { ...empty(), order: [...ROLES], ours: Object.fromEntries(ROLES.map((r, i) => [r, c[i]!])), theirs: ROLES.map((role, i) => ({ champion: c[i + 5]!, role })) }
    return t.advisor!.overview(t.state(board), 'next').team?.win ?? null
  })
  fs.writeFileSync(`${file}.out`, JSON.stringify(chances))
}
