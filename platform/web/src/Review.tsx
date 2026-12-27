import { useEffect, useState, type ReactNode } from 'react'
import { api, type Game, type Group, type PlayerReview, type Review as ReviewData, type Swing } from './api.ts'
import { Notes } from './Notes.tsx'
import { ReviewPaper, usePaper } from './paper.tsx'
import { ART, Choice, Face, Pager, phone, Problem, ProLines, splashOf, tall, useAction, Views } from './bits.tsx'

type Part = 'summary' | 'map' | 'players' | 'team' | 'notes'
const PARTS: [Part, string][] = [['summary', 'Moments'], ['map', 'Watch'], ['players', 'Players'], ['team', 'Team'], ['notes', 'Notes']]
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const POSITION = { top: 'Top', jungle: 'Jungle', mid: 'Mid', bot: 'Bot', support: 'Support' }

/** One game, told in order: how it went, the moments that decided it, then the players and the team. */
export function Review({ group, game, onBack }: { group: Group; game: string; onBack: () => void }) {
  const [data, setData] = useState<ReviewData | null>(null), [games, setGames] = useState<Game[]>([])
  const load = useAction(async () => setData(await api.review(group.id, game)))
  useEffect(() => { void load.run(); api.games(group.id).then((g) => setGames(g.games.filter((x) => x.reviewed)), () => {}) }, [])
  const at = games.findIndex((g) => g.id === game), step = (to: Game | undefined, name: string) => <button disabled={!to} onClick={() => { location.hash = to!.id }}>{name}</button>
  return <div className="report">
    <button className="quiet back" onClick={onBack}>All games</button>
    {data ? <Loaded data={data} group={group} steps={at >= 0 && games.length > 1 && <>{step(games[at + 1], 'Previous game')}{step(games[at - 1], 'Next game')}</>} /> : load.problem ? <div><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></div> : <p role="status">Loading the review…</p>}
  </div>
}

/** Phones show one part at a time; larger screens show all of it. Without a group it is a shared copy: no notes. */
export function Loaded({ data, group, steps }: { data: ReviewData; group?: Group; steps?: ReactNode }) {
  const [printing, print] = usePaper(), small = phone()
  const [part, setPart] = useState<Part>('summary')
  const [swing, setSwing] = useState(data.watch ?? 0)
  const [minute, setMinute] = useState(data.swings[data.watch ?? 0]?.snap ?? 0)
  const [who, setWho] = useState(Math.max(0, data.players.findIndex((p) => p.member)))
  const [side, setSide] = useState('pro'), [team, setTeam] = useState('score')
  const show = (to: Part) => { setPart(to); if (small) window.scrollTo?.(0, 0); else document.querySelector(`[data-part=${to}]`)?.scrollIntoView?.({ behavior: matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }
  const play = (s: Swing) => { setMinute(Math.max(0, s.from)); show('map') }
  const player = data.players[who]!, first = data.swings[small ? swing : data.watch ?? 0]
  const star = [...data.players].sort((a, b) => +!!b.member - +!!a.member || b.kills - a.kills)[0]!.champion
  const from = /^(\w+) (from|in) (.+)$/.exec(data.headline)
  const numbers = <Numbers key={who} player={player} only={small ? side : undefined} />, advice = <Advice key={`a${who}`} player={player} />

  return <>{printing && <ReviewPaper data={data} group={group?.name ?? 'Shared review'} />}<div className="parts game" data-view={small ? part : undefined}>
    <header className={`told ${data.won ? 'up' : 'down'}`}>{!small && <img className="art" src={splashOf(star)} alt="" />}
      {steps && <div className="actions not-phone">{steps}</div>}
      <h1>{from ? <><span>{from[1]}</span>{' '}<span>{from[2]}</span>{' '}<b>{from[3]}</b></> : data.headline}</h1>
      <dl className="game-facts"><div><dt>Date</dt><dd>{new Date(data.played_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</dd></div><div><dt>Length</dt><dd>{clock(data.seconds)}</dd></div>
        {data.score.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.us.toLocaleString()} to {r.them.toLocaleString()}</dd></div>)}
        <div className="not-phone"><dt>Patch</dt><dd>{data.patch}</dd></div><div className="against"><dt>Against</dt><dd>{data.opponents.map((p) => <Face key={p.position} patch={data.patch} champion={p.champion} name={p.champion_name} theirs now />)}</dd></div></dl></header>
    {small && <Views label="Parts of the review" view={part} views={PARTS.filter(([name]) => group || name !== 'notes')} onView={show} />}
    <section data-part="summary" className="wide" aria-labelledby="r-chance"><div className="chart-head"><h2 id="r-chance">{data.won ? 'How you won' : 'How you lost'}</h2><p className="soft">Your chance of winning, minute by minute</p></div>
      <Chart data={data} wide={!small} /></section>
    {first && <section data-part="summary" className="wide watch-first" aria-labelledby="r-first"><h2 id="r-first">{small ? 'Moments' : 'Watch this first'}</h2>
      {small && <ol className="swings" aria-label="Moments">{data.swings.map((s, i) => <li key={i}><button aria-pressed={i === swing} onClick={() => setSwing(i)}><span className={`num ${s.good ? '' : 'them'}`}>{i + 1}</span>{' '}<b>{change(s)}</b><span className="hidden">, {s.title} at {clock(s.at)}</span></button></li>)}</ol>}
      <Moment data={data} swing={first} number={data.swings.indexOf(first) + 1} onPlay={() => play(first)} /></section>}
    {!small && data.swings.length > 1 && <section data-part="summary" className="wide bare" aria-labelledby="r-others"><h2 id="r-others">The other big swings</h2>
      <div className="moments">{data.swings.map((s, i) => s !== first && <Moment key={i} data={data} swing={s} number={i + 1} onPlay={() => play(s)} />)}</div></section>}
    <section data-part="map" className="wide" aria-labelledby="r-map"><h2 id="r-map">Watch the game</h2><Replay data={data} minute={minute} setMinute={setMinute} /></section>
    <section data-part="players" className="wide bare" aria-labelledby="r-players"><h2 id="r-players" className="not-phone">Players</h2>
      <ol className="lineup-strip">{data.players.map((p, i) => <li key={p.position}><button className="card5" aria-pressed={i === who} onClick={() => setWho(i)}><img src={tall(p.champion)} alt="" loading="lazy" /><small>{POSITION[p.position]}</small><b>{p.member ?? 'Other'}</b><small>{p.champion_name}{p.gold15 !== null && !small && `, ${p.gold15 < 0 ? '−' : '+'}${Math.abs(p.gold15).toLocaleString()} gold at 15`}</small></button></li>)}</ol>
      <div className="player-report"><div><h3 className="big-name">{player.member ?? 'Someone else'}</h3><p className="kda">{player.champion_name}, {POSITION[player.position].toLowerCase()}, <b>{player.kills} / {player.deaths} / {player.assists}</b><span className="hidden"> kills, deaths and assists</span></p>
        {small && <Choice label="Show" value={side} onChange={setSide} options={[...compares(player), ['fix', 'Practise']]} />}
        {(!small || side === 'fix') && advice}</div>{(!small || side !== 'fix') && <div>{numbers}</div>}</div></section>
    <section data-part="team" aria-labelledby="r-team"><h2 id="r-team">The team</h2>
      {small && <Choice label="Show" value={team} onChange={setTeam} options={[['score', 'Numbers'], ['firsts', 'Firsts'], ['draft', 'Draft']]} />}
      {(!small || team === 'score') && <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">You</th><th scope="col">Them</th></tr></thead>
        <tbody>{[...data.score, ...data.habits].map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.us}</td><td>{r.them}</td></tr>)}</tbody></table>}
      {(!small || team === 'firsts') && data.firsts.length > 0 && <><h3>Who got there first</h3><table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">Who</th><th scope="col">Pros win after it</th></tr></thead>
        <tbody>{data.firsts.map((f) => <tr key={f.label}><th scope="row">{f.label}</th><td className={f.us ? 'won' : 'lost'}>{f.us ? 'You' : 'Them'}</td><td>{f.pro}%</td></tr>)}</tbody></table></>}</section>
    {(!small || team === 'draft') && <section data-part="team" aria-labelledby="r-draft"><h2 id="r-draft">The draft</h2>
      <table className="compare the-draft"><thead><tr><th scope="col">Role</th><th scope="col">You</th><th scope="col">Them</th></tr></thead><tbody>{data.players.map((p) => { const foe = data.opponents.find((o) => o.position === p.position)
        return <tr key={p.position}><th scope="row">{POSITION[p.position]}</th><td><span className="with-face"><Face patch={data.patch} champion={p.champion} name="" />{p.champion_name}</span></td><td>{foe && <span className="with-face"><Face patch={data.patch} champion={foe.champion} name="" theirs />{foe.champion_name}</span>}</td></tr> })}</tbody></table>
      <h3>Lane swap</h3><p>{data.swap}</p></section>}
    {group && <Notes group={group} data={data} minute={minute} onMinute={(m) => { setMinute(m); show('map') }} onPaper={print} />}
  </div></>
}

/** One swing: where everybody was, what happened and what it did to the chance. */
const Moment = ({ data, swing: s, number, onPlay }: { data: ReviewData; swing: Swing; number: number; onPlay: () => void }) => <article className="moment">
  <Places data={data} minute={s.snap} from={s.from * 60} to={Math.max(s.snap, s.to) * 60} still={`Where everyone was around ${clock(s.at)}`} />
  <div><p className="when"><span className={`num ${s.good ? '' : 'them'}`}>{number}</span> <b>{clock(s.at)}</b></p><h3>{s.title}</h3><p>{s.story} {s.pro}</p>
    <p className={s.good ? 'won' : 'lost'}><b>Win chance {s.before}% to {s.after}%</b></p><button onClick={onPlay}>Play it<span className="hidden">: {s.title} at {clock(s.at)}</span></button></div></article>

export const change = (s: Swing) => `${s.after > s.before ? '+' : '−'}${Math.abs(s.after - s.before)}`

export const Stats = ({ player }: { player: { stats: PlayerReview['stats'] } }) => {
  const usual = player.stats.some((s) => s.usual)
  return <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">You</th>{usual && <th scope="col">Usual</th>}<th scope="col">Pro</th></tr></thead>
    <tbody>{player.stats.map((s) => <tr key={s.label}><th scope="row">{s.label}</th><td>{s.shade < 0 ? <b className="short">{s.you}<span className="hidden"> (short of a pro)</span></b> : s.you}</td>{usual && <td>{s.usual}</td>}<td>{s.pro}</td></tr>)}</tbody></table>
}

/** Beside pros, beside ranked players in the same role, and what they built. */
const compares = ({ ranked = [], items = [] }: PlayerReview): [string, string][] => [['pro', 'Pros'], ...(ranked.length ? [['ranked', 'Ranked'] as [string, string]] : []), ...(items.length ? [['items', 'Items'] as [string, string]] : [])]
function Numbers({ player, only }: { player: PlayerReview; only?: string }) {
  const [chosen, setShow] = useState('pro'), options = compares(player), show = options.some(([k]) => k === only) ? only! : only ? 'pro' : chosen, { ranked = [], items = [], usual_items: missing = [] } = player
  return <>
    {!only && options.length > 1 && <Choice label="Compare with" value={show} options={options} onChange={setShow} />}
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
  {player.tilt && <p>Died {player.tilt.worst} times in a row without a kill or assist, from {player.tilt.from} to {player.tilt.to}.</p>}
  {player.work.length === 0 && <p>Nothing stands out in this game.</p>}
  <ul className="work">{work.map((w) => <li key={w.title}><b>{w.title}</b><p>{w.text}</p><p>Try: {w.tip.charAt(0).toLowerCase() + w.tip.slice(1)}</p></li>)}</ul>
    {phone() && <Pager page={page} pages={player.work.length} onPage={setPage} />}
    {player.good.length > 0 && <p>Went well: {player.good.join('; ')}.</p>}
  </>
}

const LEFT = 32, TOP = 14, BOTTOM = 20
/** Win chance by minute. The coloured stretches are the swings, numbered as they are below it. */
export function Chart({ data, wide }: { data: ReviewData; wide?: boolean }) {
  const W = wide ? 1000 : 340, H = wide ? 210 : 150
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
  return <div className={`chart${wide ? ' wide-chart' : ''}`}>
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

/** Everybody on the map at one minute, and who died between two seconds. Riot saves positions once a minute. */
function Places({ data, minute, from, to, still }: { data: ReviewData; minute: number; from: number; to: number; still?: string }) {
  const now = data.replay.at[minute] ?? [], faces = [...data.players, ...data.opponents], deaths = data.replay.kills.filter((k) => k[0] > from && k[0] <= to && k[3] !== null)
  const marks = <>{faces.map((f, i) => now[2 * i] == null ? null :
    <li key={i} style={{ left: `${now[2 * i]! / 10}%`, top: `${now[2 * i + 1]! / 10}%` }}><Face patch={data.patch} champion={f.champion} name={still ? '' : `${f.champion_name}${i < 5 ? '' : ', opponent'}`} theirs={i > 4} /></li>)}
    {deaths.map((k, i) => <li key={`d${i}`} className={`death ${k[2] < 5 ? '' : 'them'}`} style={{ left: `${k[3]! / 10}%`, top: `${k[4]! / 10}%` }}>
      <svg viewBox="0 0 12 12" {...(still ? { 'aria-hidden': true } : { role: 'img', 'aria-label': `${faces[k[2]]!.champion_name} died at ${clock(k[0])}` })}><path d="M2 2l8 8M10 2l-8 8" /></svg></li>)}</>
  return <div className={`map replay${still ? ' still' : ''}`} {...(still ? { role: 'img', 'aria-label': still } : {})}><img src={ART.map} alt="" width={512} height={512} />{still ? <ul aria-hidden="true">{marks}</ul> : <ul aria-label={`Positions at minute ${minute}`}>{marks}</ul>}</div>
}

const FRAME = 800 // milliseconds a minute of the game takes
/** The whole game, a minute at a time. */
function Replay({ data, minute, setMinute }: { data: ReviewData; minute: number; setMinute: (m: number) => void }) {
  const last = data.replay.at.length - 1, [playing, setPlaying] = useState(false), swing = data.swings.find((s) => minute >= s.from && minute <= Math.max(s.to, s.snap))
  useEffect(() => { if (!playing) return; if (minute >= last) return setPlaying(false); const t = setTimeout(() => setMinute(minute + 1), FRAME); return () => clearTimeout(t) }, [playing, minute])
  const took = data.replay.took.filter((t) => t[0] > (minute - 1) * 60 && t[0] <= minute * 60), chance = data.chance[Math.min(minute, data.chance.length - 1)]!
  return <div className="film"><Places data={data} minute={minute} from={(minute - 1) * 60} to={minute * 60} />
    <div><p className="film-clock" aria-hidden="true">{minute}:00</p><p className="film-chance"><b className={chance >= 50 ? 'won' : 'lost'}>{Math.round(chance)}%</b> to win</p>
      <div className="scrub"><button onClick={() => { if (!playing && minute >= last) setMinute(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button><label><span>Minute {minute}</span><input type="range" min={0} max={last} value={minute} onChange={(e) => { setPlaying(false); setMinute(+e.target.value) }} /></label></div>
      <p className="took">{took.map((t) => `${t[1] ? 'You' : 'They'} took ${t[2]} at ${clock(t[0])}.`).join(' ')}{swing && <> {swing.title} at {clock(swing.at)}.</>}</p>
      <p className="soft">Round: your team. Square: opponents. X: a death in the minute before. Riot saves places once a minute.</p></div></div>
}
