import { useEffect, useState } from 'react'
import { api, type Group, type Scouted, type ScoutReport } from './api.ts'
import { Dialog, Face, Loading, fits, Pager, Problem, useAction } from './bits.tsx'
import { championName, SEATS } from './lineup.ts'

const SHOWN = fits(66, 500)
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
type Data = Awaited<ReturnType<typeof api.scouting>>

export default function Scouting({ group, onBack }: { group: Group; onBack: () => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [chosen, setChosen] = useState('')
  const [adding, setAdding] = useState(false)
  const refresh = async () => setData(await api.scouting(group.id))
  const load = useAction(refresh)
  const remove = useAction(async (r: ScoutReport) => { await api.removeReport(group.id, r.id); await refresh() })
  const waiting = !!data?.reports.some((r) => r.state === 'waiting')
  useEffect(() => { void load.run() }, [])
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => { api.scouting(group.id).then(setData, () => {}) }, 5000)
    return () => clearInterval(timer)
  }, [waiting, group.id])
  if (!data) return <Loading title="Scouting" load={load} onBack={onBack} />
  const r = data.reports.find((x) => x.id === chosen) ?? data.reports[0]
  return <div className="report parts scouting">
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>Scouting</h1></header>
    {remove.problem && <Problem>{remove.problem}</Problem>}
    <div className="pick">{data.reports.length > 1 && r ? <select aria-label="Report" value={r.id} onChange={(e) => setChosen(e.target.value)}>{data.reports.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : r && <h2>{r.name}</h2>}
      {group.role !== 'viewer' && <button className={r ? '' : 'main'} disabled={waiting} onClick={() => setAdding(true)}>New report</button>}
      {r?.can_delete && <button className="quiet" disabled={remove.busy} onClick={() => remove.run(r)}>Delete<span className="hidden"> {r.name}</span></button>}</div>
    {!r && <p>Look up a Clash team, or opponents you agreed to play: their champions, roles and what they rely on.</p>}
    {r?.state === 'waiting' && <p role="status">Reading their games. This takes about three minutes for five players, and you can leave this page.</p>}
    {r?.state === 'failed' && <p className="problem">{r.problem}</p>}
    {r?.result && <Report key={r.id} report={r} patch={data.patch} />}
    {adding && <NewReport group={group} onClose={() => setAdding(false)} onMade={async (made) => { setChosen(made.id); await refresh(); setAdding(false) }} />}
  </div>
}

function Report({ report, patch }: { report: ScoutReport; patch: string }) {
  const { players, together } = report.result!, [who, setWho] = useState(0), p = players[who]
  return <>
    <p className="soft">Read {day(report.created_at)}, kept until {day(report.expires_at)}.{players.length > 1 && ` They shared ${together} of these games.`}</p>
    {players.length > 1 && <div className="faces" role="group" aria-label="Player">{players.map((x, i) => <button key={x.riot_id} aria-pressed={i === who} onClick={() => setWho(i)}>{x.champions[0] ? <Face patch={patch} champion={x.champions[0][0]} name="" theirs /> : <i className="blank them" />}<span>{x.riot_id.split('#')[0]}</span><span className="soft">{x.seat === null ? 'No role' : SEATS[x.seat]}</span></button>)}</div>}
    {p && <Player key={who} p={p} patch={patch} />}
  </>
}

function Player({ p, patch }: { p: Scouted; patch: string }) {
  const [page, setPage] = useState(0)
  return <section aria-label={p.riot_id}>
    <p><b>{p.riot_id}</b>, won {p.wins} of their last {p.games} ranked and Clash games. {p.seats.length > 0 && `Played ${p.seats.map(([s, n]) => `${SEATS[s]!.toLowerCase()} ${n}`).join(', ')}.`}</p>
    {!p.games && <p>No ranked or Clash games in the last three months.</p>}
    <ul className="rows">{p.champions.slice(page * SHOWN, (page + 1) * SHOWN).map(([c, games, wins]) => <li key={c}><span className="with-face"><Face patch={patch} champion={c} name="" theirs /><span><b>{championName(c)}</b>{p.relies_on.includes(c) && <><br /><span className="tag">relies on it</span></>}</span></span><span>won {wins} of {games}</span></li>)}</ul>
    <Pager page={page} pages={Math.ceil(p.champions.length / SHOWN)} onPage={setPage} />
  </section>
}

function NewReport({ group, onClose, onMade }: { group: Group; onClose: () => void; onMade: (r: ScoutReport) => Promise<void> }) {
  const [text, setText] = useState(''), [clash, setClash] = useState(false), [agreed, setAgreed] = useState(false)
  const make = useAction(async () => onMade(await api.scout(group.id, text.split('\n').map((x) => x.trim()).filter(Boolean), clash)))
  return <Dialog title="New report" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void make.run() }}>
    {make.problem && <Problem>{make.problem}</Problem>}
    <label htmlFor="scouted">{clash ? 'Riot ID of one of them' : 'Riot IDs, one on each line, up to five'}</label>
    <textarea id="scouted" required rows={clash ? 1 : 5} maxLength={300} autoCapitalize="none" spellCheck={false} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
    <label className="tick"><input type="checkbox" checked={clash} onChange={(e) => setClash(e.target.checked)} />Find the rest of their Clash team</label>
    <label className="tick"><input type="checkbox" required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />They're our Clash opponents, or agreed to play us</label>
    <p className="soft">Not for people you meet in champion select. Riot hides their names on purpose.</p>
    <div className="actions"><button className="main" disabled={make.busy}>Look them up</button><button type="button" onClick={close}>Cancel</button></div>
  </form>}</Dialog>
}
