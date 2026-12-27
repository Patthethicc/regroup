import { useEffect, useState } from 'react'
import { api, type Goal, type Group, type Practice as PracticeData } from './api.ts'
import { Dialog, Problem, useAction } from './bits.tsx'

const VERDICT = { improved: 'Improved', worse: 'Worse', 'no clear change': 'No clear change' }
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`

/** One habit at a time, judged once after 20 games. */
export function Practice({ group }: { group: Group }) {
  const [data, setData] = useState<PracticeData | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [ending, setEnding] = useState(false)
  const refresh = async () => setData(await api.practice(group.id))
  const load = useAction(refresh)
  useEffect(() => { void load.run() }, [])
  const coach = group.role === 'owner' || group.role === 'coach'
  if (!data) return load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading…</p>
  const { goal } = data
  return <>
    {goal ? <Current goal={goal} /> : <p>Pick one habit to work on. After 20 games the app says whether it changed, compared with each player's own usual.{!coach && ' A coach can start one.'}</p>}
    {coach && <div className="actions"><button className={goal && !goal.verdict ? '' : 'main'} onClick={() => setChoosing(true)}>{goal ? 'Pick another habit' : 'Pick a habit'}</button>{goal && <button onClick={() => setEnding(true)}>{goal.verdict ? 'Finish' : 'Stop'}</button>}</div>}
    {data.past.length > 0 && <><h3>Earlier goals</h3><ul className="rows">{data.past.map((g) => <li key={g.started}><div><b>{g.name}</b><br /><span className="soft">{new Date(g.started).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, {g.played} of {g.of} games</span></div><span className="tag">{g.verdict ? VERDICT[g.verdict] : 'Stopped early'}</span></li>)}</ul></>}
    {choosing && <Choose group={group} data={data} onClose={() => setChoosing(false)} onDone={async () => { await refresh(); setChoosing(false) }} />}
    {ending && goal && <End group={group} goal={goal} onClose={() => setEnding(false)} onDone={async () => { await refresh(); setEnding(false) }} />}
  </>
}

const Current = ({ goal }: { goal: Goal }) => <>
  <h3>{goal.verdict ? `${VERDICT[goal.verdict]}: ${goal.name.toLowerCase().replace('cs', 'CS')}` : goal.name}</h3>
  <table className="compare"><tbody>
    <tr><th scope="row">When you started</th><td>{goal.now}</td></tr>
    <tr><th scope="row">Since then</th><td>{goal.level ?? 'No games yet'}</td></tr>
    <tr><th scope="row">A clear improvement</th><td>around {goal.target}</td></tr>
    <tr><th scope="row">Games played</th><td>{goal.played} of {goal.of}</td></tr></tbody></table>
  {goal.verdict ? <p>The change was {signed(goal.change!)} a game against each player's usual, probably between {signed(goal.low!)} and {signed(goal.high!)}. This says whether the habit changed, not why.</p>
    : <p>{goal.tip} The verdict comes after game {goal.of}.</p>}
</>

function Choose({ group, data, onClose, onDone }: { group: Group; data: PracticeData; onClose: () => void; onDone: () => Promise<void> }) {
  const ready = data.habits.filter((h) => h.games >= data.needed)
  const [habit, setHabit] = useState(ready[0]?.key ?? '')
  const start = useAction(async () => { await api.startGoal(group.id, habit); await onDone() })
  return <Dialog title="Pick a habit" onClose={onClose}>{(close) => !ready.length ? <><p>This needs {data.needed} games to know what is usual for you. You have {Math.max(...data.habits.map((h) => h.games))}.</p><button onClick={close}>Close</button></>
    : <form onSubmit={(e) => { e.preventDefault(); void start.run() }}>
      {start.problem && <Problem>{start.problem}</Problem>}
      <label htmlFor="habit">Habit</label>
      <select id="habit" value={habit} onChange={(e) => setHabit(e.target.value)}>{ready.map((h) => <option key={h.key} value={h.key}>{h.name}</option>)}</select>
      <p>{ready.find((h) => h.key === habit)?.tip}</p>
      {data.goal && <p>This ends the current goal{data.goal.verdict ? '' : ' before its verdict'}.</p>}
      <div className="actions"><button className="main" disabled={start.busy}>Start</button><button type="button" onClick={close}>Cancel</button></div></form>}</Dialog>
}

function End({ group, goal, onClose, onDone }: { group: Group; goal: Goal; onClose: () => void; onDone: () => Promise<void> }) {
  const end = useAction(async () => { await api.endGoal(group.id); await onDone() })
  return <Dialog title={goal.verdict ? 'Finish this goal?' : 'Stop this goal?'} onClose={onClose}>{(close) => <>
    {end.problem && <Problem>{end.problem}</Problem>}
    <p>{goal.verdict ? 'It moves to your earlier goals.' : `There is no verdict before game ${goal.of}. You can't carry on with it later.`}</p>
    <div className="actions"><button className={goal.verdict ? 'main' : 'danger'} disabled={end.busy} onClick={() => end.run()}>{goal.verdict ? 'Finish' : 'Stop'}</button><button onClick={close}>Cancel</button></div></>}</Dialog>
}
