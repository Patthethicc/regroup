import { useEffect, useState } from 'react'
import { api, type Group, type PlayerPage, type PlayedGame, type Solo, type Trends } from './api.ts'
import { Banner, Choice, Face, fits, Pager, phone, Problem, ProLines, splashOf, tall, useAction, Views } from './bits.tsx'
import { Pros } from './Trends.tsx'

type Listed = Awaited<ReturnType<typeof api.players>>[number]
type Part = 'stats' | 'form' | 'champs' | 'played' | 'pros'
const PARTS: [Part, string][] = [['pros', 'Vs pros'], ['stats', 'Numbers'], ['form', 'Form'], ['champs', 'Champions'], ['played', 'Games']]
const NAMES = { top: 'Top', jungle: 'Jungle', mid: 'Mid', bot: 'Bot', support: 'Support' }
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const games = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`

/** Everybody with games, each behind the champion they play most. */
export function Wall({ group, onOpen }: { group: Group; onOpen: (page: string) => void }) {
  const [people, setPeople] = useState<Listed[] | null>(null)
  const [page, setPage] = useState(0), size = phone() ? 3 * Math.max(1, Math.min(3, Math.floor((window.innerHeight - 270) / 160))) : 12
  const load = useAction(async () => setPeople(await api.players(group.id)))
  useEffect(() => { void load.run() }, [])
  if (!people) return load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading players…</p>
  if (!people.length) return <p>Players show here once a game with them is in.</p>
  return <><ul className="wall">{people.slice(page * size, page * size + size).map((p) => <li key={p.id}><button onClick={() => onOpen(`player/${p.id}`)}>
    <img src={tall(p.champion)} alt="" width={308} height={560} loading="lazy" /><b>{p.name}</b><small><span>{NAMES[p.position]}, </span><span>won {p.wins} of {p.games}</span></small></button></li>)}</ul>
    <Pager page={page} pages={Math.ceil(people.length / size)} onPage={setPage} /></>
}

export function Players({ group, onBack, onOpen }: { group: Group; onBack: () => void; onOpen: (page: string) => void }) {
  return <div className="report"><button className="quiet back" onClick={onBack}>All games</button><div className="parts">
    <header><h1>Players</h1><p className="soft">Ranked Flex games with this group.</p></header><section className="wide" aria-label="Players"><Wall group={group} onOpen={onOpen} /></section></div></div>
}

/** One person's games with the group. */
export function Player({ group, person, onBack, onOpen }: { group: Group; person: string; onBack: () => void; onOpen: (page: string) => void }) {
  const [data, setData] = useState<PlayerPage | null>(null)
  const [more, setMore] = useState<{ trends: Trends | null; solo: Solo[] } | null>(null)
  const [part, setPart] = useState<Part>('pros')
  const load = useAction(async () => setData(await api.player(group.id, person)))
  useEffect(() => {
    void load.run()
    // These take longer, and the page is useful without them.
    void Promise.all([api.trends(group.id).catch(() => null), api.solo(group.id).catch(() => [])]).then(([trends, solo]) => setMore({ trends, solo }))
  }, [])
  const back = <button className="quiet back" onClick={onBack}>All players</button>
  if (!data) return <div className="report">{back}<h1>Player</h1>{load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading…</p>}</div>
  if (!data.games) return <div className="report">{back}<h1>{data.name}</h1><p>No games with this group yet.</p></div>
  const patch = data.played[0]!.patch, deep = more?.trends?.players?.find((p) => p.id === person), last = data.played.slice(0, 20)
  return <div className="report">{back}<div className="parts player" data-view={part}>
    <Banner art={splashOf(data.champions[0]!.champion)}><h1>{data.name}</h1>
      <p>{NAMES[data.position!]}, won <b>{data.wins} of {data.games}</b> ({Math.round(100 * data.wins / data.games)}%)</p>
      <div className="strip" role="img" aria-label={`Won ${last.filter((g) => g.won).length} of the last ${last.length}`}>{[...last].reverse().map((g) => <i key={g.id} className={g.won ? 'win' : ''} />)}</div></Banner>
    <Views label="Parts of the player page" view={part} views={PARTS} wide={{ pros: 'Next to the pros', stats: 'Numbers and form', champs: 'Champions and games' }} onView={setPart} />
    <section data-part="pros" className="wide" aria-labelledby="p-pros"><h2 id="p-pros" className="not-phone">Next to the pros</h2><VsPros data={data} deep={deep} ready={!!more} /></section>
    <section data-part="stats" aria-labelledby="p-stats"><h2 id="p-stats" className="not-phone">Numbers</h2><Numbers data={data} solo={more?.solo.find((s) => s.person === person)} ready={!!more} /></section>
    <section data-part="form" aria-labelledby="p-form"><h2 id="p-form" className="not-phone">Form</h2><Form data={data} /></section>
    <section data-part="champs" aria-labelledby="p-champs"><h2 id="p-champs" className="not-phone">Champions</h2><Champs data={data} patch={patch} /></section>
    <section data-part="played" className="wide" aria-labelledby="p-played"><h2 id="p-played" className="not-phone">Games</h2><PlayedList data={data} onOpen={onOpen} /></section>
  </div></div>
}

type Deep = NonNullable<Trends['players']>[number]

/** How far each number is from the average pro in the same role, what that means, and what to try. */
function VsPros({ data, deep, ready }: { data: PlayerPage; deep?: Deep; ready: boolean }) {
  const [view, setView] = useState('gap')
  if (!ready) return <p role="status">Comparing with pros…</p>
  if (!deep?.stats.length) return <p>This needs 8 games in one role, and 10 games for the group.</p>
  const role = NAMES[data.position!].toLowerCase()
  const lines = <ProLines stats={deep.stats} />
  const words = <><h3>What it says</h3><ul className="plain said-list">{deep.said?.map((x) => <li key={x}>{x}</li>)}</ul></>
  const fix = <><h3>What to work on</h3>{deep.work.length ? <ul className="work">{deep.work.map((w) => <li key={w.text}><p>{w.text}</p><p>Try: {w.tip.charAt(0).toLowerCase() + w.tip.slice(1)}</p></li>)}</ul> : <p>Nothing stands out yet.</p>}</>
  const alike = <Pros twin={deep.twin} patch={data.played[0]!.patch} who={data.name} />
  const from = <p className="soft">The average {role} in 1,768 pro games of 2026, from Leaguepedia, counted the same way as yours. Pro games are slower and tidier than Flex, so being behind is normal: look at what is furthest off.</p>
  if (!phone()) return <div className="vs"><div>{lines}{from}</div><div>{words}{fix}</div><div><h3>Plays like</h3>{alike}</div></div>
  return <><Choice label="Show" value={view} onChange={setView} options={[['gap', 'Gap'], ['said', 'Meaning'], ['fix', 'To fix'], ['like', 'Pro like you']]} />
    {view === 'gap' ? lines : view === 'said' ? <>{words}{from}</> : view === 'fix' ? fix : alike}</>
}

function Numbers({ data, solo, ready }: { data: PlayerPage; solo?: Solo; ready: boolean }) {
  const [view, setView] = useState('all')
  const lately = data.numbers.some((n) => n.lately !== null), ranked = data.numbers.some((n) => n.ranked !== null)
  const role = NAMES[data.position!].toLowerCase()
  return <>
    <dl className="facts">{(['Kills', 'Deaths', 'Assists'] as const).map((k, i) => <div key={k}><dt>{k}</dt><dd>{data.average[i]!.toFixed(1)}</dd></div>)}</dl>
    <Choice label="Compare with" value={view} onChange={setView} options={[['all', 'Ranked'], ['solo', 'Solo Queue']]} />
    {view === 'all' && <><table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">All games</th>{lately && <th scope="col">Last 10</th>}{ranked && <th scope="col">Ranked</th>}</tr></thead>
      <tbody>{data.numbers.map((n) => <tr key={n.label}><th scope="row">{n.label}</th><td>{n.all}</td>{lately && <td>{n.lately}</td>}{ranked && <td>{n.ranked}</td>}</tr>)}</tbody></table>
      <p className="soft">From {games(data.counted)} as {role}.{ranked && ' Ranked is the middle player in that role, Gold to Emerald.'}</p>
      {data.roles.length > 1 && <p className="soft">Roles: {data.roles.map(([r, n, w]) => `${NAMES[r].toLowerCase()} ${w} of ${n} won`).join(', ')}.</p>}</>}
    {view === 'solo' && (!ready ? <p role="status">Loading…</p> : solo && solo.seat !== null ? <><table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">Flex</th><th scope="col">Solo</th></tr></thead><tbody>{solo.numbers.map((n) => <tr key={n.label}><th scope="row">{n.label}</th><td>{n.flex}</td><td>{n.solo}</td></tr>)}</tbody></table><p className="soft">{games(solo.flex_games)} here and {solo.solo_games} in Solo Queue, in the same role.</p></> : <p>This needs 5 games in the same role, here and in Solo Queue.</p>)}
  </>
}

const SHOWN = { cs: ['CS a minute', (g: PlayedGame) => g.cs, 1], part: ['Part in kills', (g: PlayedGame) => g.part, 0], deaths: ['Deaths', (g: PlayedGame) => g.deaths, 0] } as const
const W = 340, H = 190, LEFT = 30, MOST = 40, RUN = 5

/** One dot for each game, and the average of every five in a row. */
function Form({ data }: { data: PlayerPage }) {
  const support = data.position === 'support'
  const [what, setWhat] = useState<keyof typeof SHOWN>(support ? 'part' : 'cs'), [at, setAt] = useState<number | null>(null)
  const list = data.played.filter((g) => g.position === data.position).slice(0, MOST).reverse(), [label, of, digits] = SHOWN[what], unit = what === 'part' ? '%' : ''
  if (list.length < RUN) return <p>This needs {RUN} games as {NAMES[data.position!].toLowerCase()}.</p>
  const values = list.map(of), top = what === 'part' ? 100 : Math.ceil(Math.max(...values, 1) / 2) * 2
  const x = (i: number) => LEFT + 6 + (i * (W - LEFT - 14)) / (list.length - 1), y = (v: number) => 8 + (1 - v / top) * (H - 30)
  const run = values.slice(RUN - 1).map((_, i) => ({ i: i + RUN - 1, v: values.slice(i, i + RUN).reduce((a, b) => a + b, 0) / RUN }))
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), to = ((e.clientX - box.left) / box.width) * W
    setAt(Math.max(0, Math.min(list.length - 1, Math.round(((to - LEFT - 6) * (list.length - 1)) / (W - LEFT - 14)))))
  }
  const g = at === null ? null : list[at]!
  return <>
    <Choice label="Show" value={what} onChange={(v) => setWhat(v as keyof typeof SHOWN)} options={Object.entries(SHOWN).filter(([k]) => !support || k !== 'cs').map(([k, v]) => [k, v[0]])} />
    <div className="chart"><svg viewBox={`0 0 ${W} ${H}`} role="img" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}
      aria-label={`${label} in the last ${list.length} games as ${NAMES[data.position!].toLowerCase()}. The first five average ${run[0]!.v.toFixed(1)}${unit}, the newest five ${run.at(-1)!.v.toFixed(1)}${unit}.`}>
      {[0, top / 2, top].map((v) => <g key={v}><line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} className="rule" /><text x={LEFT - 5} y={y(v) + 4} textAnchor="end">{v}{unit}</text></g>)}
      <text x={LEFT + 6} y={H - 5}>{day(list[0]!.played_at)}</text><text x={W} y={H - 5} textAnchor="end">{day(list.at(-1)!.played_at)}</text>
      {g && <line x1={x(at!)} x2={x(at!)} y1={8} y2={H - 22} className="cross" />}
      <polyline points={run.map((r) => `${x(r.i).toFixed(1)},${y(r.v).toFixed(1)}`).join(' ')} className="trend" />
      {list.map((one, i) => <circle key={one.id} cx={x(i)} cy={y(values[i]!)} r={i === at ? 6 : 4} className={one.won ? 'spot win' : 'spot'} />)}
    </svg><p className="soft readout">{g ? `${day(g.played_at)}, ${g.champion_name}, ${g.won ? 'won' : 'lost'}: ${values[at!]!.toFixed(digits)}${unit}` : 'Filled dots are wins. The line is the average of five games in a row.'}</p></div>
    <p>{label}: <b>{run.at(-1)!.v.toFixed(1)}{unit}</b> in the newest five, {(values.reduce((a, b) => a + b, 0) / values.length).toFixed(1)}{unit} over all {list.length} shown.</p>
  </>
}

function Champs({ data, patch }: { data: PlayerPage; patch: string }) {
  const [page, setPage] = useState(0), size = fits(66, 420, 6)
  return <>
      <ul className="rows">{data.champions.slice(page * size, page * size + size).map((c) => <li key={c.champion}><div className="with-face"><Face patch={patch} champion={c.champion} name="" /><span><b>{c.champion_name}</b><br /><span className="soft">{c.average.map((n) => n.toFixed(1)).join(' / ')}{data.position !== 'support' && `, ${c.cs.toFixed(1)} CS a minute`}</span></span></div><span className="tag">won {c.wins} of {c.games}</span></li>)}</ul>
      <Pager page={page} pages={Math.ceil(data.champions.length / size)} onPage={setPage} /></>
}

function PlayedList({ data, onOpen }: { data: PlayerPage; onOpen: (page: string) => void }) {
  const [on, setOn] = useState(''), [page, setPage] = useState(0), size = fits(62, 490, 6)
  const list = data.played.filter((g) => !on || g.champion === on)
  return <><label className="only">Champion<select value={on} onChange={(e) => { setOn(e.target.value); setPage(0) }}><option value="">All, {data.games}</option>{data.champions.map((c) => <option key={c.champion} value={c.champion}>{c.champion_name}, {c.games}</option>)}</select></label>
    <ul className="results">{list.slice(page * size, page * size + size).map((g) => <li key={g.id} className={g.won ? 'win' : ''}><Face patch={g.patch} champion={g.champion} name="" /><span><b>{g.won ? 'Won' : 'Lost'}</b> on {g.champion_name}<br /><span className="soft">{NAMES[g.position]}, {g.minutes} min, {day(g.played_at)}</span></span>
      <span className="score"><b><span className="hidden">Kills, deaths and assists: </span>{g.kills} / {g.deaths} / {g.assists}</b><br /><span className="soft">{g.position === 'support' ? `in on ${g.part}%` : `${g.cs.toFixed(1)} CS a minute`}</span></span>
      {g.reviewed && <button aria-label={`Review: ${g.won ? 'won' : 'lost'} on ${g.champion_name}, ${day(g.played_at)}`} onClick={() => onOpen(g.id)} />}</li>)}</ul>
    <Pager page={page} pages={Math.ceil(list.length / size)} onPage={setPage} /></>
}
