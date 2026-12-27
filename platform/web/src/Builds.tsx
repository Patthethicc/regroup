import { useEffect, useState } from 'react'
import { api, type GameHelp, type Group } from './api.ts'
import { Choice, Face, phone, Problem, useAction } from './bits.tsx'
import { ROLES, SEAT_NAMES, type Board, type Seat } from './board.ts'

type Enemy = { champion: string; role: Seat; sure: boolean }
const listed = (rows: string[]) => rows.length < 2 ? rows.join('') : `${rows.slice(0, -1).join(', ')} and ${rows.at(-1)}`

/** Runes and items for each of your five against these enemies, from what ranked players take. */
export default function Builds({ group, board, enemies, patch, name }: { group: Group; board: Board; enemies: Enemy[]; patch: string; name: (c: string) => string }) {
  const [builds, setBuilds] = useState<GameHelp['builds'] | null>(null), [who, setWho] = useState<Seat | null>(null), [view, setView] = useState('runes')
  const load = useAction(async () => setBuilds((await api.help(group.id)).builds))
  useEffect(() => { void load.run() }, [])
  const seats = ROLES.filter((s) => board.ours[s]), seat = who && seats.includes(who) ? who : seats[0]
  if (load.problem) return <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></>
  if (!builds) return <p role="status">Loading…</p>
  if (!seat) return <p>Pick your champions on the board first.</p>
  const champion = board.ours[seat]!, b = builds[`${champion}|${ROLES.indexOf(seat)}`], foe = enemies.find((e) => e.role === seat), swap = foe && b?.into?.[foe.champion]
  // What part of their damage is magic, from how much each enemy usually deals.
  const magic = enemies.flatMap((e) => builds[`${e.champion}|${ROLES.indexOf(e.role)}`]?.magic ?? []), mean = magic.reduce((a, x) => a + x, 0) / (magic.length || 1)
  const kind = magic.length < 3 ? null : mean >= 50 ? 'magic' : mean <= 30 ? 'physical' : null, extra = kind ? b?.versus?.[kind] ?? [] : []
  const share = (n: number, of: number) => `${Math.round((100 * n) / of)}%`
  const runes = b && <div><h3>Runes</h3>
    {swap && foe && <p>Into {name(foe.champion)}, {swap[1]}% take <b>{swap[0]}</b>. It's usually {swap[2]}%.</p>}
    {(b.paged ?? 0) >= 20 ? b.pages!.map(([page, n], i) => <div className="rune-set" key={i}><p><b>{page[0]}</b> <span className="soft">{share(n, b.paged!)} of pages</span></p><p>{page.slice(1, 4).join(', ')}</p><p>With {page.slice(4, 6).join(' and ')}</p><p className="soft">{page.slice(6).join(', ')}</p></div>)
      : <ul className="rows">{b.runes.map(([r, n]) => <li key={r}><b>{r}</b><span>{share(n, b.games)}</span></li>)}</ul>}
    {foe && !swap && <p className="soft">People don't change runes much into {name(foe.champion)}{foe.sure ? '' : ', if that is the lane'}, or there are too few games to tell.</p>}</div>
  const items = b && <div><h3>Items</h3>
    {kind && <p>Their damage is mostly {kind}. {extra.length ? <>Then people finish more {listed(extra.map(([i, there, usual]) => `${i} (${there}%, usually ${usual}%)`))}.</> : 'People don\'t change much for that here.'}</p>}
    {!kind && <p className="soft">{magic.length < 3 ? 'Add three enemies to see what changes against their damage.' : 'Their damage is mixed, so the usual items fit.'}</p>}
    <ul className="rows">{b.items.slice(0, phone() ? 4 : 6).map(([i, n]) => <li key={i}><b>{i}</b><span>in {share(n, b.games)}</span></li>)}</ul></div>
  return <>
    <div className="faces" role="group" aria-label="Player">{seats.map((s) => <button key={s} aria-pressed={s === seat} onClick={() => setWho(s)}><Face patch={patch} champion={board.ours[s]!} name={name(board.ours[s]!)} /><span>{SEAT_NAMES[s]}</span></button>)}</div>
    {!b ? <p>Too few ranked games with {name(champion)} {SEAT_NAMES[seat].toLowerCase()}.</p>
      : <>{phone() ? <><Choice label="Show" value={view} onChange={setView} options={[['runes', 'Runes'], ['items', 'Items']]} />{view === 'runes' ? runes : items}</> : <div className="beside-each">{runes}{items}</div>}
        <p className="soft">What people take in {b.games.toLocaleString()} ranked games, not proof that it wins more. It isn't counted in the win chance.</p></>}
  </>
}
