import { useEffect, useState } from 'react'
import { api, type Group, type PlayerReview, type Review as ReviewData, type Swing } from './api.ts'
import { Notes } from './Notes.tsx'
import { ReviewPaper, usePaper } from './paper.tsx'
import { ART, Banner, Choice, Face, Pager, phone, Problem, ProLines, splashOf, useAction, Views } from './bits.tsx'

type Part = 'summary' | 'map' | 'players' | 'fix' | 'notes'
const PARTS: [Part, string][] = [['summary', 'Summary'], ['map', 'Map'], ['players', 'Players'], ['fix', 'To fix'], ['notes', 'Notes']]
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const POSITION = { top: 'top', jungle: 'jungle', mid: 'mid', bot: 'bot', support: 'support' }

/** One game. Phones show one part at a time; larger screens show all of it. */
export function Review({ group, game, onBack }: { group: Group; game: string; onBack: () => void }) {
  const [data, setData] = useState<ReviewData | null>(null)
  const load = useAction(async () => setData(await api.review(group.id, game)))
  useEffect(() => { void load.run() }, [])
  return <div className="report">
    <button className="quiet back" onClick={onBack}>All games</button>
    {data ? <Loaded data={data} group={group} /> : load.problem ? <div><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></div> : <p role="status">Loading the review…</p>}
  </div>
}

/** Without a group it is a shared copy: no notes. */
export function Loaded({ data, group }: { data: ReviewData; group?: Group }) {
  const [printing, print] = usePaper()
  const [part, setPart] = useState<Part>('summary')
  const [swing, setSwing] = useState(data.watch ?? 0)
  const [minute, setMinute] = useState(data.swings[data.watch ?? 0]?.snap ?? 0)
  const [who, setWho] = useState(Math.max(0, data.players.findIndex((p) => p.member)))
  const choose = (i: number) => { setSwing(i); setMinute(data.swings[i]!.snap) }
  const show = (to: Part) => { setPart(to); window.scrollTo?.(0, 0) }
  const watch = data.watch === null ? null : data.swings[data.watch]!
  const player = data.players[who]!
  const star = [...data.players].sort((a, b) => +!!b.member - +!!a.member || b.kills - a.kills)[0]!.champion

  return <>{printing && <ReviewPaper data={data} group={group?.name ?? 'Shared review'} />}<div className="parts" data-view={part}>
    <Banner art={phone() ? undefined : splashOf(star)}>
      <h1>{data.headline}</h1>
      <p className="soft">{new Date(data.played_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, {clock(data.seconds)}, patch {data.patch}</p>
    </Banner>
    <Views label="Parts of the review" view={part} views={PARTS.filter(([name]) => group || name !== 'notes')} wide={{ summary: 'What happened', players: 'Players', notes: 'Notes' }} onView={show} />
    <section data-part="summary" aria-label="Summary">
      <div className="lineups">
        <ul aria-label="Your team">{data.players.map((p) => <li key={p.position}><Face patch={data.patch} champion={p.champion} name={p.champion_name} /></li>)}</ul>
        <ul aria-label="Opponents">{data.opponents.map((p) => <li key={p.position}><Face patch={data.patch} champion={p.champion} name={p.champion_name} theirs /></li>)}</ul>
      </div>
      <h2>Win chance</h2>
      <Chart data={data} />
      {watch && <p className="first">Watch {clock(watch.at)} first: {watch.title.charAt(0).toLowerCase() + watch.title.slice(1)}. <button className="text" onClick={() => { choose(data.watch!); show('map') }}>See it on the map</button></p>}
      <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">You</th><th scope="col">Them</th></tr></thead>
        <tbody>{[...data.score, ...data.habits].map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.us}</td><td>{r.them}</td></tr>)}</tbody></table>
    </section>
    <section data-part="map" aria-label="Turning points">
      {data.swings.length > 0 && <ol className="swings" aria-label="Turning points">{data.swings.map((s, i) => <li key={i}><button aria-pressed={i === swing} onClick={() => choose(i)}>
        <span className={`num ${s.good ? '' : 'them'}`}>{i + 1}</span>{' '}<span className="swing-title">{s.title}</span>{' '}<b>{change(s)}</b><span className="hidden">, at {clock(s.at)}</span></button></li>)}</ol>}
      <Replay data={data} minute={minute} setMinute={setMinute} />
      {data.swings[swing] && <div className="story"><h2>{clock(data.swings[swing].at)} {data.swings[swing].title}</h2>
        <p>{data.swings[swing].story} {data.swings[swing].pro} Win chance went from {data.swings[swing].before}% to {data.swings[swing].after}%.</p></div>}
    </section>
    <section data-part="players" aria-labelledby="r-players">
      <h2 id="r-players" className="not-phone">Players</h2>
      <Pick data={data} who={who} setWho={setWho} />
      <p className="kda"><b className="not-phone">{player.member ?? 'Someone else'}, </b>{player.champion_name}: {player.kills} kills, {player.deaths} deaths, {player.assists} assists{player.gold15 !== null && !phone() && `, ${Math.abs(player.gold15).toLocaleString()} gold ${player.gold15 < 0 ? 'behind' : 'ahead of'} their lane at 15`}</p>
      <Numbers key={who} player={player} />
    </section>
    <section data-part="fix" aria-labelledby="r-fix">
      <h2 id="r-fix" className="not-phone">To fix</h2>
      <div className="only-phone"><Pick data={data} who={who} setWho={setWho} /></div>
      <Advice key={who} player={player} />
      <details><summary>Objectives and lane swap</summary>
        <ul className="plain">{data.firsts.map((f) => <li key={f.label}>{f.label}: {f.us ? 'yours' : 'theirs'}. Pro teams that get it win {f.pro}%.</li>)}</ul><p>{data.swap}</p></details>
    </section>
    {group && <Notes group={group} data={data} minute={minute} onMinute={(m) => { setMinute(m); show('map') }} onPaper={print} />}
  </div></>
}

export const change = (s: Swing) => `${s.after > s.before ? '+' : '−'}${Math.abs(s.after - s.before)}`

const Pick = ({ data, who, setWho }: { data: ReviewData; who: number; setWho: (i: number) => void }) =>
  <div className="faces" role="group" aria-label="Player">{data.players.map((p, i) => <button key={p.position} aria-pressed={i === who} onClick={() => setWho(i)}>
    <Face patch={data.patch} champion={p.champion} name="" /><span>{p.member ?? 'Other'}</span><span className="hidden">, {POSITION[p.position]}</span></button>)}</div>

export const Stats = ({ player }: { player: Pick<PlayerReview, 'stats'> }) => {
  const usual = player.stats.some((s) => s.usual)
  return <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">You</th>{usual && <th scope="col">Usual</th>}<th scope="col">Pro</th></tr></thead>
    <tbody>{player.stats.map((s) => <tr key={s.label}><th scope="row">{s.label}</th><td>{s.shade < 0 ? <b className="short">{s.you}<span className="hidden"> (short of a pro)</span></b> : s.you}</td>{usual && <td>{s.usual}</td>}<td>{s.pro}</td></tr>)}</tbody></table>
}

/** Beside pros, beside ranked players in the same role, and what they built. */
function Numbers({ player }: { player: PlayerReview }) {
  const [show, setShow] = useState('pro'), { ranked = [], items = [], usual_items: missing = [] } = player
  const options: [string, string][] = [['pro', 'Pros'], ...(ranked.length ? [['ranked', 'Ranked'] as [string, string]] : []), ...(items.length ? [['items', 'Items'] as [string, string]] : [])]
  return <>
    {options.length > 1 && <Choice label="Compare with" value={show} options={options} onChange={setShow} />}
    {show === 'pro' && <ProLines stats={player.stats} />}
    {show === 'ranked' && <><table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">You</th><th scope="col">Middle</th><th scope="col">Better than</th></tr></thead>
      <tbody>{ranked.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.you}</td><td>{r.usual}</td><td>{r.better === null ? '' : `${r.better}%`}</td></tr>)}</tbody></table>
      <p className="soft">Against Flex players from Gold to Emerald in the same role. One game says little.</p></>}
    {show === 'items' && <><ul className="rows">{items.map((i) => <li key={i.name}><span>{i.name}</span><span className="tag">{i.often === null ? 'not a common item here' : `in ${i.often}% of games`}</span></li>)}</ul>
      <p className="soft">{missing.length > 0 && `Common here but not bought: ${missing.join(', ')}. `}From ranked games on this champion. Common isn't always best.</p></>}
  </>
}

function Advice({ player }: { player: PlayerReview }) {
  const [page, setPage] = useState(0)
  if (!player.member) return <p>There is no advice for people outside the group.</p>
  const work = phone() ? player.work.slice(page, page + 1) : player.work
  return <>
  <p className="who-name"><b>{player.member}</b>, {player.champion_name}</p>
  {player.tilt && <p>Died {player.tilt.worst} times in a row without a kill or assist, from {player.tilt.from} to {player.tilt.to}.</p>}
  {player.work.length === 0 && <p>Nothing stands out in this game.</p>}
  <ul className="work">{work.map((w) => <li key={w.title}><b>{w.title}</b><p>{w.text}</p><p>Try: {w.tip.charAt(0).toLowerCase() + w.tip.slice(1)}</p></li>)}</ul>
    {phone() && <Pager page={page} pages={player.work.length} onPage={setPage} />}
    {player.good.length > 0 && <p>Went well: {player.good.join('; ')}.</p>}
  </>
}

const W = 340, H = 150, LEFT = 32, TOP = 14, BOTTOM = 20
/** Win chance by minute. The coloured stretches are the turning points, numbered as on the map. */
export function Chart({ data }: { data: ReviewData }) {
  const [at, setAt] = useState<number | null>(null)
  const last = data.chance.length - 1
  const x = (m: number) => LEFT + (m * (W - LEFT - 6)) / last, y = (v: number) => TOP + ((100 - v) * (H - TOP - BOTTOM)) / 100
  const line = (a: number, b: number) => data.chance.slice(a, b + 1).map((v, i) => `${x(a + i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const spots = data.swings.reduce<{ x: number; y: number }[]>((done, s) => {
    const mid = x((s.from + s.to) / 2), v = data.chance[Math.round((s.from + s.to) / 2)] ?? 50
    const spot = { x: Math.min(W - 9, mid), y: v > 50 ? y(v) + 20 : y(v) - 20 }
    if (done.some((d) => Math.abs(d.x - spot.x) < 17 && Math.abs(d.y - spot.y) < 17)) spot.y += v > 50 ? 18 : -18
    return [...done, { ...spot, y: Math.max(9, Math.min(H - BOTTOM - 9, spot.y)) }]
  }, [])
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setAt(Math.max(0, Math.min(last, Math.round((((e.clientX - box.left) / box.width) * W - LEFT) * last / (W - LEFT - 6)))))
  }
  return <div className="chart">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}
      aria-label={`Win chance by minute. ${data.swings.map((s, i) => `${i + 1}: ${s.title} at ${clock(s.at)}, from ${s.before}% to ${s.after}%`).join('. ')}.`}>
      {[100, 50, 0].map((v) => <g key={v}><line x1={LEFT} x2={W - 6} y1={y(v)} y2={y(v)} className="rule" /><text x={LEFT - 5} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
      {Array.from({ length: Math.floor(last / 10) + 1 }, (_, i) => i * 10).map((m) => <text key={m} x={x(m)} y={H - 5} textAnchor={m ? 'middle' : 'start'}>{m || '0 min'}</text>)}
      <polyline points={line(0, last)} className="trend" />
      {data.swings.map((s, i) => <polyline key={i} points={line(s.from, s.to)} className={`stretch ${s.good ? '' : 'them'}`} />)}
      {data.swings.map((s, i) => <g key={i} className={`mark ${s.good ? '' : 'them'}`}><rect x={spots[i]!.x - 8} y={spots[i]!.y - 8} width="16" height="16" rx="3" /><text x={spots[i]!.x} y={spots[i]!.y + 4} textAnchor="middle">{i + 1}</text></g>)}
      {at !== null && <g><line x1={x(at)} x2={x(at)} y1={TOP} y2={H - BOTTOM} className="cross" /><circle cx={x(at)} cy={y(data.chance[at]!)} r="4" className="dot" /></g>}
    </svg>
    <p className="soft readout">{at === null ? 'How often pro teams win from the same position.' : `Minute ${at}: ${Math.round(data.chance[at]!)}%`}</p>
  </div>
}

/** Where everybody was. Riot saves positions once a minute, so nothing in between is shown. */
function Replay({ data, minute, setMinute }: { data: ReviewData; minute: number; setMinute: (m: number) => void }) {
  const last = data.replay.at.length - 1, now = data.replay.at[minute] ?? []
  const during = (t: number) => t > (minute - 1) * 60 && t <= minute * 60
  const faces = [...data.players, ...data.opponents]
  const deaths = data.replay.kills.filter((k) => during(k[0]) && k[3] !== null)
  const took = data.replay.took.filter((t) => during(t[0]))
  return <div>
    <div className="map replay"><img src={ART.map} alt="" width={512} height={512} />
      <ul aria-label={`Positions at minute ${minute}`}>{faces.map((f, i) => now[2 * i] == null ? null :
        <li key={i} style={{ left: `${now[2 * i]! / 10}%`, top: `${now[2 * i + 1]! / 10}%` }}><Face patch={data.patch} champion={f.champion} name={`${f.champion_name}${i < 5 ? '' : ', opponent'}`} theirs={i > 4} /></li>)}
        {deaths.map((k, i) => <li key={`d${i}`} className={`death ${k[2] < 5 ? '' : 'them'}`} style={{ left: `${k[3]! / 10}%`, top: `${k[4]! / 10}%` }}>
          <svg viewBox="0 0 12 12" role="img" aria-label={`${faces[k[2]]!.champion_name} died at ${clock(k[0])}`}><path d="M2 2l8 8M10 2l-8 8" /></svg></li>)}</ul></div>
    <label className="scrub"><span>Minute {minute}</span><input type="range" min={0} max={last} value={minute} onChange={(e) => setMinute(+e.target.value)} /></label>
    <p className="soft took">{took.length ? took.map((t) => `${t[1] ? 'You' : 'They'} took ${t[2]} at ${clock(t[0])}`).join('. ') + '.' : 'Round: your team. Square: opponents. X: a death in the minute before.'}</p>
  </div>
}
