// What the draft room and the match page both show from the maths.
import { useEffect, useMemo, useState } from 'react'
import { Pager, phone } from './bits.tsx'
import { ROLES, SEAT_NAMES, type Tools } from './board.ts'
import type { Estimate, Made, Slow, Step } from './pregame/advice/types.ts'

export type State = ReturnType<Tools['state']>
export const pct = (x: number) => `${x.toFixed(1)}%`
export const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}`
export const listed = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`)
export const Range = ({ of }: { of: Estimate }) => <span className="soft">probably {Math.round(of.low!)} to {Math.round(of.high!)}%</span>

/** Plays drafts out a little at a time, so the page keeps answering clicks. Null until it's done. */
export function useSlow<T>(tools: Tools | null, state: State | null, what: Slow, read: (a: NonNullable<Tools['advisor']>) => T): T | null {
  const [done, setDone] = useState<{ key: unknown; value: T } | null>(null), key = JSON.stringify([state, what])
  useEffect(() => {
    const a = tools?.advisor
    if (!a || !state) return
    let timer = 0
    const work = a.prepare!(state, what)[Symbol.iterator](), some = () => {
      const until = performance.now() + 12
      while (performance.now() < until) if (work.next().done) return setDone({ key, value: read(a) })
      timer = window.setTimeout(some)
    }
    timer = window.setTimeout(some)
    return () => clearTimeout(timer)
  }, [key, tools])
  return done?.key === key ? done.value : null
}
/** The win chance after each pick, in the order they were made. */
export const useSteps = (tools: Tools | null, state: State | null, made: Made[]) => useSlow(tools, state, { made }, (a) => (made.length ? a.track(state!, made, {}) : []))

export const checksOf = (tools: Tools, state: State) => tools.advisor!.checks!(state).sort((a, b) => +(b.state === 'warn') - +(a.state === 'warn') || +(a.state === 'open') - +(b.state === 'open'))
const STATE = { warn: 'Look at this', ok: 'Fine', open: 'Too early' }
export function CheckList({ tools, state }: { tools: Tools; state: State }) {
  const checks = useMemo(() => checksOf(tools, state), [state, tools])
  return <ul className="rows">{checks.map((c, i) => <li key={i}><span>{c.text}{c.fix.length > 0 && <><br /><span className="tag">{listed(c.fix.slice(0, 3).map(tools.name))} would fix it</span></>}</span><span className={`tag${c.state === 'warn' ? ' short' : ''}`}>{STATE[c.state]}{c.points ? `, ${signed(c.points)}` : ''}</span></li>)}</ul>
}

export function PickByPick({ tools, steps }: { tools: Tools; steps: Step[] | null }) {
  const [at, setAt] = useState(0), size = phone() ? 6 : 11, first = Math.min(at, Math.max(0, Math.ceil((steps?.length ?? 0) / size) - 1))
  if (!steps?.length) return <p>Each pick's effect on your win chance shows here.</p>
  return <><table className="compare"><thead><tr><th scope="col">Choice</th><th scope="col">Points</th><th scope="col">Chance</th></tr></thead><tbody>{steps.slice(first * size, (first + 1) * size).map((s, i) => <tr key={i}><th scope="row">{s.kind === 'side' ? `You are ${s.id}` : `${s.ours ? 'You' : 'They'} picked ${tools.name(s.id)}`}</th><td>{s.change === null ? 'No data' : signed(s.change)}</td><td>{s.noData ? 'No data' : pct(s.after.win)}</td></tr>)}</tbody></table><Pager page={first} pages={Math.ceil(steps.length / size)} onPage={setAt} /></>
}

/** The win chance taken apart by role. Points are for us, so a strong enemy has a minus. */
export function Breakdown({ tools, steps, foes }: { tools: Tools; steps: Step[]; foes: { champion: string; role: string }[] }) {
  const side = steps.find((s) => s.kind === 'side'), picks = steps.filter((s) => s.kind === 'pick'), sum = picks.reduce((x, s) => x + (s.change ?? 0), 0)
  const cell = (s?: Step) => s ? <>{tools.name(s.id)} <b>{s.change === null ? 'no data' : signed(s.change)}</b></> : 'Nobody yet'
  return <table className="compare breakdown"><thead><tr><th scope="col">Role</th><th scope="col">You</th><th scope="col">Them</th></tr></thead><tbody>
    {ROLES.map((r) => <tr key={r}><th scope="row">{SEAT_NAMES[r]}</th><td>{cell(picks.find((s) => s.ours && s.role === r))}</td><td>{cell(picks.find((s) => !s.ours && s.id === foes.find((f) => f.role === r)?.champion))}</td></tr>)}
    <tr><th scope="row">Even start</th><td colSpan={2}>50%</td></tr>{side && <tr><th scope="row">{side.id === 'blue' ? 'Blue side, you pick first' : 'Red side, they pick first'}</th><td colSpan={2}>{signed(side.change ?? 0)}</td></tr>}
    <tr><th scope="row">All ten champions</th><td colSpan={2}>{signed(sum)}</td></tr><tr><th scope="row">Win chance</th><td colSpan={2}><b>{pct(steps.at(-1)!.after.win)}</b></td></tr></tbody></table>
}
