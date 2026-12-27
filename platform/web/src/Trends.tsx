import { useEffect, useState } from 'react'
import { api, type Group, type Rate, type Trends as TrendsData, type Twin } from './api.ts'
import { ART, Choice, Face, fits, Pager, phone, Problem, ProCredit, ProLines, useAction, Views } from './bits.tsx'
import { TrendsPaper, usePaper } from './paper.tsx'
import { Practice } from './Practice.tsx'


type Part = 'habits' | 'losses' | 'where' | 'players' | 'sessions'
const PARTS: [Part, string][] = [['habits', 'Habits'], ['losses', 'Losses'], ['where', 'Map'], ['players', 'Players'], ['sessions', 'Sessions']]
const ROLES = [['top', 'Top'], ['jng', 'Jungle'], ['mid', 'Mid'], ['bot', 'Bot'], ['sup', 'Support']] as const
const percent = (a: number, b: number) => Math.round((100 * a) / Math.max(1, b))

/** What repeats across the group's games. */
export function Trends({ group, onBack, onOpen }: { group: Group; onBack: () => void; onOpen: (game: string) => void }) {
  const [data, setData] = useState<TrendsData | null>(null)
  const [printing, print] = usePaper()
  const [part, setPart] = useState<Part>('habits')
  const load = useAction(async () => setData(await api.trends(group.id)))
  useEffect(() => { void load.run() }, [])
  const show = (to: Part) => { setPart(to); window.scrollTo?.(0, 0) }
  return <div className="report">
    <button className="quiet back" onClick={onBack}>All games</button>
    {!data ? load.problem ? <div><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></div> : <p role="status">Going through your games…</p>
      : !data.habits ? <><h1>Trends</h1><p>This needs {data.needed} games. You have {data.games} so far.</p></>
      : <>{printing && <TrendsPaper data={data} group={group.name} />}<div className="parts" data-view={part}>
        <header><h1>Trends</h1><p className="soft">{data.wins} wins and {data.games - data.wins} losses in {data.games} games. {data.last.filter(Boolean).length} of the last {data.last.length} won.</p></header>
    <Views label="Parts of the trends" view={part} views={PARTS} wide={{ habits: 'Habits and losses', where: 'Map and players', sessions: 'Sessions' }} onView={show} />
        <Habits data={data} /><Losses data={data} onOpen={onOpen} /><Where data={data} /><Players data={data} onOpen={onOpen} /><Sessions group={group} data={data} onOpen={onOpen} onPaper={print} />
      </div></>}
  </div>
}

/** One bar for each row, all on the same 0 to 100% scale. The numbers are always written out. */
export const Bars = ({ rows, what }: { rows: Rate[]; what: string }) => <ul className="bars">{rows.map((r) => <li key={r.label}>
  <span>{r.label}</span><b>{r.of ? `${percent(r.won, r.of)}%` : 'None yet'}</b><span className="bar" aria-hidden="true"><i style={{ width: `${percent(r.won, r.of)}%` }} /></span><span className="soft">{r.won} of {r.of} {what}</span></li>)}</ul>

function Habits({ data }: { data: TrendsData }) {
  const [view, setView] = useState('habits')
  const [page, setPage] = useState(0)
  const habits = data.habits!, SIZE = phone() ? 4 : 5
  return <section data-part="habits" aria-labelledby="t-habits">
    <h2 id="t-habits">What goes with your wins and losses</h2>
    <Choice label="Show" value={view} onChange={setView} options={[['habits', 'Habits'], ['gold', 'Gold at 15'], ['dragons', 'Dragons'], ...(data.tilt ? [['tilt', 'Tilt'] as [string, string]] : [])]} />
    {view === 'habits' && <><p className="soft">Most costly first, judged by how much each one matters in pro games.</p>
      <ul className="rows">{habits.slice(page * SIZE, (page + 1) * SIZE).map((h) => <li key={h.name}><div><b>{h.name}</b><br /><span className="soft">{h.detail.charAt(0).toUpperCase() + h.detail.slice(1)}</span></div><span className="tag">{h.verdict.charAt(0).toUpperCase() + h.verdict.slice(1)}</span></li>)}</ul>
      <Pager page={page} pages={Math.ceil(habits.length / SIZE)} onPage={setPage} /></>}
    {view === 'gold' && <><p className="soft">How often you win, by the gold difference at 15 minutes.</p><Bars rows={data.gold!} what="won" /></>}
    {view === 'dragons' && <><p className="soft">How often you get the dragon, by who died in the minute before.</p><Bars rows={data.dragons!} what="taken" /></>}
    {view === 'tilt' && data.tilt && <><p>{data.tilt.clear ? 'You win less right after a loss than chance explains. A break may be worth trying.' : 'No clear sign that a loss leads to the next one.'}</p>
      <Bars rows={([['after_win', 'Right after a win'], ['after_loss', 'Right after a loss'], ['after_two', 'After two losses in a row']] as const).map(([k, label]) => ({ label, won: data.tilt![k][0], of: data.tilt![k][1] }))} what="won" />
      <p className="soft">Games of one session, compared with the same sessions in a random order.</p></>}
  </section>
}

function Losses({ data, onOpen }: { data: TrendsData; onOpen: (game: string) => void }) {
  const [view, setView] = useState('losses')
  const [open, setOpen] = useState('')
  const leads = data.leads!, kinds = view === 'losses' ? data.losses!.map((k) => ({ ...k, other: `them ${k.theirs}%`, games: k.games.map((g) => ({ id: g.id, text: g.drop ?? 'No clear turning point' })) }))
    : leads.starts.map((k) => ({ ...k, other: `pros ${k.pro}%`, games: k.games.map((g) => ({ id: g.id, text: g.text })) }))
  const chosen = kinds.find((k) => k.title === open)
  return <section data-part="losses" aria-labelledby="t-losses">
    <h2 id="t-losses">How you lose</h2>
    <Choice label="Show" value={view} onChange={(v) => { setView(v); setOpen('') }} options={[['losses', 'All losses'], ['leads', 'Thrown leads']]} />
    {chosen ? <GamesOf title={chosen.title} about={chosen.text} games={chosen.games} onBack={() => setOpen('')} onOpen={onOpen} /> : <>
      <p className="soft">{view === 'losses' ? 'Share of your losses, next to how your opponents lose to you.' : `You kept ${leads.rate.us.held} of ${leads.rate.us.leads} leads over 70% (${leads.rate.us.share}%). Pro teams keep ${leads.rate.pro.share}%. This is what went wrong first in the others.`}</p>
      <ul className="rows">{kinds.map((k) => <li key={k.title}><div><b>{k.title}</b><br /><span className="soft">{k.share}%, {k.other}{k.clear ? ', a clear difference' : ''}</span></div>
        {k.count > 0 ? <button onClick={() => setOpen(k.title)}>{k.count} {k.count === 1 ? 'game' : 'games'}<span className="hidden">: {k.title}</span></button> : <span className="tag">None</span>}</li>)}</ul></>}
  </section>
}

function GamesOf({ title, about, games, onBack, onOpen }: { title: string; about: string; games: { id: string; text: string }[]; onBack: () => void; onOpen: (game: string) => void }) {
  const [page, setPage] = useState(0), SIZE = 5
  return <><h3>{title}</h3><p className="soft">{about} Newest first.</p>
    <ul className="rows">{games.slice(page * SIZE, (page + 1) * SIZE).map((g) => <li key={g.id}><div>{g.text}</div><button onClick={() => onOpen(g.id)}>Review<span className="hidden">: {g.text}</span></button></li>)}</ul>
    <Pager page={page} pages={Math.ceil(games.length / SIZE)} onPage={setPage} />
    <button onClick={onBack}>Back to the list</button></>
}

function Where({ data }: { data: TrendsData }) {
  const [view, setView] = useState('deaths')
  const [role, setRole] = useState('top')
  const [phase, setPhase] = useState('lane')
  const [pit, setPit] = useState(0)
  const spot = data.deaths!.maps[`${role}|${phase}`]
  return <section data-part="where" aria-labelledby="t-where">
    <h2 id="t-where">Where it happens</h2>
    <Choice label="Show" value={view} onChange={setView} options={[['deaths', 'Deaths'], ['pits', 'Objectives'], ['wards', 'Wards']]} />
    {view !== 'pits' ? <>
      <div className="row two"><label>Role<select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
        <label>Time<select value={phase} onChange={(e) => setPhase(e.target.value)}><option value="lane">First 14 minutes</option><option value="later">After 14 minutes</option></select></label></div>
      {view === 'wards' ? <Wards data={data} role={ROLES.findIndex(([k]) => k === role)} phase={phase} /> : spot ? <><div className="map areas"><img src={ART.map} alt="" width={512} height={512} />
        <svg viewBox="0 0 148.7 149.8" preserveAspectRatio="none" aria-hidden="true">{spot.marks.map((m) => <path key={m.area} d={data.deaths!.shapes[m.area]} className={m.us > m.pro ? 'more' : 'less'} />)}</svg></div>
        <p className="soft">{spot.n} deaths. {spot.alone[0]}% caught alone, pros {spot.alone[1]}%.</p>
        <ul className="plain">{spot.marks.length ? spot.marks.map((m) => <li key={m.area}><span className={`key ${m.us > m.pro ? 'more' : 'less'}`} aria-hidden="true" />{m.us > m.pro ? 'More' : 'Fewer'} in {m.name}: {m.us}%, pros {m.pro}%</li>) : <li>No clear difference from pros. Most are in {spot.most.map((m) => `${m.name} (${m.us}%)`).join(', ')}.</li>}</ul></> : <p>No deaths to show here yet.</p>}
    </> : <>{phone() && data.setups!.length > 1 && <Choice label="Objective" value={String(pit)} onChange={(v) => setPit(+v)} options={data.setups!.map((s, i) => [String(i), s.name])} />}{(phone() ? data.setups!.slice(pit, pit + 1) : data.setups!).map((s) => <div key={s.name}><h3>{s.name}</h3>
      <Bars what="taken" rows={([['more', 'You had more players there'], ['same', 'Same number'], ['fewer', 'They had more']] as const).map(([k, label]) => ({ label, won: Math.round((s.us.took[k].took ?? 0) * s.us.took[k].n / 100), of: s.us.took[k].n }))} />
      <p className="soft">You have {s.us.places.pit} of five there beforehand. Pro teams have {s.pro.places.pit}.</p></div>)}</>}
  </section>
}

function Wards({ data, role, phase }: { data: TrendsData; role: number; phase: string }) {
  const here = data.wards?.[`${role}|${phase}`]
  const [who, setWho] = useState('us'), pro = data.pro_wards?.[`${role}|${phase}`]
  const pick = pro && <Choice label="Whose wards" value={who} onChange={setWho} options={[['us', 'Yours'], ['pros', 'Pros']]} />
  if (pro && who === 'pros') return <>{pick}{([['normal', 'Trinkets and support item'], ['control', 'Control wards']] as const).map(([k, name]) => <div key={k}><h3>{name}</h3>{pro[k].length ? <ul className="rows">{pro[k].slice(0, phone() ? 2 : 3).map(([place, share]) => <li key={place}><span>{place.charAt(0).toUpperCase() + place.slice(1)}</span><b>{share}%</b></li>)}</ul> : <p>Rarely placed at this time.</p>}</div>)}
    <p className="soft">Share of the wards pros in this role place, from 1,768 games of 2026 on Leaguepedia.</p></>
  if (!here?.at.length) return <>{pick}<p>No wards to show here yet.</p></>
  const control = here.at.filter((w) => w[2]).length
  return <>{pick}<div className="map areas"><img src={ART.map} alt="" width={512} height={512} />
    <svg viewBox="0 0 1000 1000" role="img" aria-label={`${here.at.length - control} wards and ${control} control wards on the map`}>{here.at.map(([x, y, c], i) => c ? <rect key={i} x={x - 11} y={y - 11} width="22" height="22" className="pink" /> : <circle key={i} cx={x} cy={y} r="11" className="ward" />)}</svg></div>
    <p className="soft">{here.at.length} of {here.total} wards. Riot doesn't say where wards go, so this shows only those placed within 3 seconds of a saved position. Your base is bottom left.</p>
    <ul className="plain"><li><span className="key round" aria-hidden="true" />Wards, {here.at.length - control}</li><li><span className="key more" aria-hidden="true" />Control wards, {control}</li></ul></>
}

function Players({ data, onOpen }: { data: TrendsData; onOpen: (page: string) => void }) {
  const [who, setWho] = useState(0)
  const [view, setView] = useState('stats')
  const p = data.players![who]!
  return <section data-part="players" aria-labelledby="t-players">
    <h2 id="t-players">Players</h2>
    <div className="pick"><label>Player<select value={who} onChange={(e) => setWho(+e.target.value)}>{data.players!.map((x, i) => <option key={i} value={i}>{x.member}, {x.position}, {x.games} games</option>)}</select></label><button onClick={() => onOpen(`player/${p.id}`)}>Full page</button></div>
    <Choice label="Show" value={view} onChange={setView} options={[['stats', 'Numbers'], ['work', 'To fix'], ['champions', 'Champions'], ['pros', 'Pros']]} />
    {view === 'pros' && <Pros key={p.member} twin={p.twin} patch={data.patch!} who={p.member} />}
    {view === 'stats' && (p.stats.length ? <ProLines stats={p.stats} /> : <p>This needs 8 games in one role.</p>)}
    {view === 'work' && (p.work.length ? <ul className="work">{p.work.map((w) => <li key={w.text}><p>{w.text}</p><p>Try: {w.tip.charAt(0).toLowerCase() + w.tip.slice(1)}</p></li>)}</ul> : <p>Nothing stands out yet.</p>)}
    {view === 'champions' && <ul className="rows">{p.champions.map((c) => <li key={c.position + c.champion}><div className="with-face"><Face patch={data.patch!} champion={c.champion} name="" /><span><b>{c.champion_name}</b><br /><span className="soft">{c.position}</span></span></div><span className="tag">{c.wins} of {c.games} won</span></li>)}</ul>}
  </section>
}

/** Whose style is closest, and who to look up for each champion. */
export function Pros({ twin, patch, who }: { twin?: Twin | null; patch: string; who: string }) {
  const [page, setPage] = useState(0), size = fits(66, 577)
  if (!twin) return <p>Pro games haven't been read yet. Come back later.</p>
  return <>
    <p>{twin.pro ? <>{who} plays most like <b>{twin.pro.name}</b> ({twin.pro.team}){twin.alike.length > 0 && <>. Both {twin.alike.join(' and ')} than others at their level</>}.</> : 'This needs 10 games in one role before it can compare styles.'}</p>
    {twin.watch.length > 0 && <><h3>Pros to watch</h3><ul className="rows">{twin.watch.slice(page * size, page * size + size).map((w) => <li key={w.champion}><div className="with-face"><Face patch={patch} champion={w.champion} name="" /><span><b>{w.pro}</b><br /><span className="soft">{w.team}</span></span></div><span className="tag">{w.champion_name}, {w.games} {w.games === 1 ? 'game' : 'games'}</span></li>)}</ul><Pager page={page} pages={Math.ceil(twin.watch.length / size)} onPage={setPage} /></>}
    <ProCredit /></>
}

function Sessions({ group, data, onOpen, onPaper }: { group: Group; data: TrendsData; onOpen: (game: string) => void; onPaper: () => void }) {
  const [view, setView] = useState('recaps')
  const [page, setPage] = useState(0)
  const size = phone() ? 1 : 6
  return <section data-part="sessions" aria-labelledby="t-sessions">
    <h2 id="t-sessions">Sessions and practice</h2>
    <Choice label="Show" value={view} onChange={setView} options={[['recaps', 'Recaps'], ['goal', 'Practice goal']]} />
    {view === 'goal' ? <Practice group={group} /> : <><div className="sessions">{data.sessions!.slice(page * size, (page + 1) * size).map((s) => <article key={s.when}>
      <h3>{s.wins} won, {s.games.length - s.wins} lost</h3><p className="soft">{new Date(s.when).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      {s.better.length > 0 && <><h4>Better than usual</h4><ul className="plain">{s.better.map((b) => <li key={b.label}>{b.label}: {b.now}, usually {b.usual}</li>)}</ul></>}
      <h4>To practise</h4><ul className="plain">{s.habits.map((h) => <li key={h.label}>{h.label}: a problem in {h.count} games</li>)}{s.players.map((p) => <li key={p.member + p.title}>{p.member}: {p.title.charAt(0).toLowerCase() + p.title.slice(1)}, in {p.count} games</li>)}
        {!s.habits.length && !s.players.length && <li>Nothing repeated across these games.</li>}</ul>
      <h4>Watch again</h4><ul className="rows">{s.watch.map((w) => <li key={w.id + w.swing}><div><b>{w.title}</b><br /><span className="soft">{w.at}, {w.before}% to {w.after}%</span></div><button onClick={() => onOpen(w.id)}>Review<span className="hidden">: {w.title}</span></button></li>)}</ul></article>)}</div>
    <Pager page={page} pages={Math.ceil(data.sessions!.length / size)} onPage={setPage} />
    <button className="link" onClick={onPaper}>Save trends as PDF</button></>}
  </section>
}
