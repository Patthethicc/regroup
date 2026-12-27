import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, type GameHelp, type Group, type Member, type Plan } from './api.ts'
import { Face, Problem, useAction } from './bits.tsx'
import { ROLES, SEAT_NAMES, type Board, type Seat } from './board.ts'
import { usePaper } from './paper.tsx'

/** What each of your five may want to remember: common builds, your plan, and their habit to fix. */
export default function GameSheet({ group, members, board, patch, name }: { group: Group; members: Member[]; board: Board; patch: string; name: (c: string) => string }) {
  const [help, setHelp] = useState<{ help: GameHelp; plans: Plan[] } | null>(null), [printing, print] = usePaper(), [who, setWho] = useState<Seat | null>(null)
  const load = useAction(async () => { const [h, c] = await Promise.all([api.help(group.id), api.champions(group.id)]); setHelp({ help: h, plans: c.plans }) })
  useEffect(() => { void load.run() }, [])
  const seats = ROLES.filter((s) => board.ours[s]), at = who && seats.includes(who) ? who : seats[0]
  if (load.problem) return <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></>
  if (!help) return <p role="status">Loading…</p>
  if (!at) return <p>Pick your champions on the board first.</p>
  const part = (seat: Seat) => {
    const c = board.ours[seat]!, i = ROLES.indexOf(seat), b = help.help.builds[`${c}|${i}`], plan = help.plans.find((p) => p.champion === c && p.seat === i)
    const player = board.players[seat], work = player ? help.help.work[player] : undefined, often = (rows: [string, number][]) => rows.map(([n, k]) => `${n} (${Math.round((100 * k) / b!.games)}%)`).join(', ')
    return <section key={seat}><h3>{name(c)} {SEAT_NAMES[seat].toLowerCase()}{player && <span className="soft"> {members.find((m) => m.id === player)?.name}</span>}</h3>
      {b ? <><p><b>Main rune</b> {often(b.runes)}</p><p><b>Items</b> {often(b.items)}</p><p className="soft">From {b.games} ranked games. Common isn't always best.</p></> : <p>Too few ranked games to show a build.</p>}
      {plan ? <p className="plan"><b>Your plan</b> {plan.text}</p> : <p className="soft">No plan written yet. You can write one under Champions.</p>}
      {work && <p><b>To work on</b> {work}</p>}</section>
  }
  return <>
    <div className="faces" role="group" aria-label="Player">{seats.map((s) => <button key={s} aria-pressed={s === at} onClick={() => setWho(s)}><Face patch={patch} champion={board.ours[s]!} name="" /><span>{SEAT_NAMES[s]}</span></button>)}</div>
    {part(at)}
    <div className="actions"><button onClick={print}>Print or save as PDF</button></div>
    {printing && <SheetPaper><h1>{group.name}</h1><p>Against {board.theirs.flatMap((e) => (e ? [name(e.champion)] : [])).join(', ') || 'nobody yet'}. Patch {patch}.</p>{seats.map(part)}</SheetPaper>}
  </>
}

/** Printing hides everything on the page except a paper at its top level, so this one goes there. */
const SheetPaper = ({ children }: { children: ReactNode }) => createPortal(<article className="paper">{children}</article>, document.querySelector('.report')!)
