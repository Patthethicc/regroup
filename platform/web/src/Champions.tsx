import { useEffect, useMemo, useState } from 'react'
import { api, type Banned, type ChampionPage, type ChampionStart, type Group, type Member, type Plan } from './api.ts'
import { Choice, Face, fits, Loading, Pager, phone, Problem, ProCredit, useAction, Views } from './bits.tsx'
import { ROLES, toolsFor, type Tools } from './board.ts'
import { SEATS } from './lineup.ts'
import { Facts } from './Live.tsx'

type View = 'lookup' | 'plans' | 'bans'
const VIEWS: [View, string][] = [['lookup', 'Look up'], ['plans', 'Plans'], ['bans', 'Bans']]
const letters = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '')
const percent = (n: number, of: number) => `${Math.round((100 * n) / of)}%`

/** One champion at a time: what it does, what people build, how it went for you, and your plan for it. */
export default function Champions({ group, members, onBack }: { group: Group; members: Member[]; onBack: () => void }) {
  const [start, setStart] = useState<ChampionStart | null>(null)
  const [view, setView] = useState<View>('lookup')
  const [chosen, setChosen] = useState<string | null>(null)
  const refresh = async () => setStart(await api.champions(group.id))
  const load = useAction(refresh)
  useEffect(() => { void load.run() }, [])
  if (!start) return <Loading title="Champions" load={load} onBack={onBack} />
  const name = (c: string) => start.champions.find(([id]) => id === c)?.[1] ?? c
  const open = (c: string) => { setChosen(c); setView('lookup'); window.scrollTo?.(0, 0) }
  return <div className="report parts" data-view={view}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>Champions</h1><p className="soft">Patch {start.patch}</p></header>
    <Views label="Parts of the champions page" view={view} views={VIEWS} wide={{ lookup: 'Look up and plans', bans: 'Bans' }} onView={setView} />
    <section data-part="lookup" aria-labelledby="c-look"><h2 id="c-look" className="not-phone">Look up</h2>
      {chosen ? <One key={chosen} {...{ group, members, start, champion: chosen, refresh }} name={name} onClose={() => setChosen(null)} /> : <Search start={start} onPick={setChosen} />}</section>
    <section data-part="plans" aria-labelledby="c-plans"><h2 id="c-plans" className="not-phone">Your plans</h2><Plans {...{ start, name, open }} /></section>
    <section data-part="bans" aria-labelledby="c-bans"><h2 id="c-bans" className="not-phone">Most banned</h2><Bans {...{ group, name, open }} patch={start.patch} /></section>
  </div>
}

function Search({ start, onPick }: { start: ChampionStart; onPick: (c: string) => void }) {
  const [text, setText] = useState(''), typed = letters(text), [page, setPage] = useState(0)
  const found = useMemo(() => start.champions.filter(([id, n]) => letters(n).includes(typed) || letters(id).includes(typed))
    .sort((a, b) => +letters(b[1]).startsWith(typed) - +letters(a[1]).startsWith(typed)), [typed])
  const size = 5 * fits(70, 330, 6)
  return <form onSubmit={(e) => { e.preventDefault(); if (typed && found[0]) onPick(found[0][0]) }}>
    <label htmlFor="look">Champion</label><input id="look" type="search" autoComplete="off" value={text} onChange={(e) => { setText(e.target.value); setPage(0) }} />
    <ul className="grid looking" aria-label="Champions">{found.slice(page * size, (page + 1) * size).map(([c, n]) => <li key={c}><button type="button" onClick={() => onPick(c)}><Face patch={start.patch} champion={c} name="" now /><span>{n}</span></button></li>)}</ul>
    {!found.length && <p>No champion with that name.</p>}
    <Pager page={page} pages={Math.ceil(found.length / size)} onPage={setPage} />
  </form>
}

function One({ group, members, start, champion, name, refresh, onClose }: { group: Group; members: Member[]; start: ChampionStart; champion: string; name: (c: string) => string; refresh: () => Promise<void>; onClose: () => void }) {
  const [data, setData] = useState<ChampionPage | null>(null), [show, setShow] = useState('facts')
  const load = useAction(async () => setData(await api.champion(group.id, champion)))
  useEffect(() => { void load.run() }, [])
  return <>
    <div className="champion-head"><Face patch={start.patch} champion={champion} name="" now /><h2>{name(champion)}</h2><button onClick={onClose}>Another</button></div>
    <Choice label="Show" value={show} options={[['facts', 'Facts'], ['build', 'Builds'], ['lanes', 'Lanes'], ['us', 'Record'], ['plan', 'Plan']]} onChange={setShow} />
    {!data ? load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading…</p>
      : show === 'facts' ? <Facts sheets={[data.sheet]} patch={start.patch} />
      : show === 'build' ? <Builds data={data} />
      : show === 'lanes' ? <Lanes {...{ group, members, champion }} />
      : show === 'us' ? <Us {...{ data, members }} />
      : <PlanForm {...{ group, start, champion, refresh }} seats={data.builds.map((b) => b.seat)} />}
  </>
}

function Builds({ data }: { data: ChampionPage }) {
  const [seat, setSeat] = useState(''), [from, setFrom] = useState(data.builds.length ? 'ranked' : 'pros'), rows = from === 'pros' ? data.pros : data.builds
  const b = rows.find((x) => String(x.seat) === seat) ?? [...rows].sort((a, z) => z.games - a.games)[0], pro = from === 'pros' ? data.pros.find((x) => x === b) : undefined
  const who = <Choice label="Whose builds" value={from} options={[['ranked', 'Ranked'], ['pros', 'Pros']]} onChange={setFrom} />
  if (!b) return <>{who}<p>{from === 'pros' ? 'Pros have hardly played this champion in the last year.' : 'Too few ranked games with this champion so far.'}</p></>
  const list = (title: string, rows: [string, number][]) => <table className="compare"><thead><tr><th scope="col">{title}</th><th scope="col">Games</th></tr></thead><tbody>{rows.map(([n, c]) => <tr key={n}><th scope="row">{n}</th><td>in {percent(c, b.games)}</td></tr>)}</tbody></table>
  return <>
    {who}
    {rows.length > 1 && <Choice label="Role" value={String(b.seat)} options={rows.map((x) => [String(x.seat), SEATS[x.seat]!])} onChange={setSeat} />}
    <p className="soft">{b.games} {pro ? 'pro' : 'ranked'} games as {SEATS[b.seat]!.toLowerCase()}{pro && `, ${pro.wins} won. Most by ${pro.by.map(([n]) => n).join(', ')}`}. Common isn't always best.</p>
    {list('Main rune', b.runes)}{list('Items', b.items)}{pro && <ProCredit />}
  </>
}

/** The numbers are fetched only when somebody opens this. */
function Lanes({ group, members, champion }: { group: Group; members: Member[]; champion: string }) {
  const [tools, setTools] = useState<Tools | null>(null), [role, setRole] = useState('')
  const load = useAction(async () => setTools(toolsFor(await api.drafts(group.id), members)))
  useEffect(() => { void load.run() }, [])
  if (!tools) return load.problem ? <Problem>{load.problem}</Problem> : <p role="status">Working it out…</p>
  if (!tools.advisor) return <p>This needs more ranked games first.</p>
  const seats = (tools.model.data?.byChampion.get(champion) ?? []).sort((a, b) => b.games30 - a.games30)
  const at = seats.find((s) => s.role === role) ?? seats[0], lanes = at && tools.advisor.lanes!(champion, at.role)
  const rows = (title: string, found: { champion: string; points: number }[]) => found.length > 0 && <><b>{title}</b><ul className="rows">{found.map((x) => <li key={x.champion}><span>{tools.name(x.champion)}</span><span className="tag">{x.points > 0 ? '+' : '−'}{Math.abs(x.points).toFixed(1)} points</span></li>)}</ul></>
  return <>
    {seats.length > 1 && <Choice label="Role" value={at!.role} options={seats.map((s) => [s.role, SEATS[ROLES.indexOf(s.role)]!])} onChange={setRole} />}
    {lanes && (lanes.good.length > 0 || lanes.bad.length > 0) ? <>{rows('Good against', lanes.good)}{rows('Hard against', lanes.bad)}<p className="soft">Change in win chance, from {at!.games30.toLocaleString()} ranked games. Still early, so take it as a hint.</p></> : <p>No lane stands out in the ranked games so far.</p>}
  </>
}

function Us({ data, members }: { data: ChampionPage; members: Member[] }) {
  const rows = Object.entries(data.played).flatMap(([who, all]) => all.map((r) => ({ ...r, who: members.find((m) => m.id === who)?.name ?? 'Someone' }))).sort((a, b) => b.games - a.games)
  return <>
    {rows.length ? <ul className="rows">{rows.slice(0, 5).map((r) => <li key={r.who + r.role}><span>{r.who}<br /><span className="tag">{r.role === 'adc' ? 'bot' : r.role}</span></span><span>won {r.wins} of {r.games}</span></li>)}</ul> : <p>Nobody here has played it in your Flex games.</p>}
    <p>{data.against.games ? `Against it you won ${data.against.wins} of ${data.against.games}.` : "You haven't played against it."}</p>
  </>
}

function PlanForm({ group, start, champion, seats, refresh }: { group: Group; start: ChampionStart; champion: string; seats: number[]; refresh: () => Promise<void> }) {
  const mine = start.plans.filter((p) => p.champion === champion)
  const [seat, setSeat] = useState(mine[0]?.seat ?? seats[0] ?? 0), old = mine.find((p) => p.seat === seat)
  const [text, setText] = useState(old?.text ?? ''), [saved, setSaved] = useState(false)
  const save = useAction(async () => { await api.writePlan(group.id, champion, seat, text); await refresh(); setSaved(true) })
  const move = (to: number) => { setSeat(to); setText(mine.find((p) => p.seat === to)?.text ?? ''); setSaved(false) }
  return <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
    {save.problem && <Problem>{save.problem}</Problem>}
    <Choice label="Role" value={String(seat)} options={SEATS.map((s, i) => [String(i), s])} onChange={(v) => move(+v)} />
    {group.role === 'viewer' ? <p className="plan">{old?.text ?? 'No plan yet.'}</p> : <>
      <label htmlFor="plan">How you want to play it</label>
      <textarea id="plan" rows={phone() ? 4 : 6} maxLength={1000} aria-describedby="plan-help" value={text} onChange={(e) => { setText(e.target.value); setSaved(false) }} />
      <p id="plan-help" className="soft">Everyone in {group.name} can read and change it. Save it empty to delete it.</p>
      <div className="actions"><button className="main" disabled={save.busy || text.trim() === (old?.text ?? '')}>Save plan</button></div></>}
    <p role="status" className="soft">{saved ? 'Saved.' : old && `${old.author ?? 'Someone who left'}, ${new Date(old.changed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}</p>
  </form>
}

function Plans({ start, name, open }: { start: ChampionStart; name: (c: string) => string; open: (c: string) => void }) {
  const [page, setPage] = useState(0), size = fits(66, 260, 7), row = (p: Plan) => <li key={p.champion + p.seat}><button onClick={() => open(p.champion)}><Face patch={start.patch} champion={p.champion} name="" /><span><b>{name(p.champion)} {SEATS[p.seat]!.toLowerCase()}</b><small>{p.text.slice(0, 70)}</small></span></button></li>
  if (!start.plans.length) return <p>No plans yet. Look up a champion and press Plan to write how you want to play it. Your plans also show on the game sheet in Draft.</p>
  return <><ul className="rows picks">{start.plans.slice(page * size, (page + 1) * size).map(row)}</ul><Pager page={page} pages={Math.ceil(start.plans.length / size)} onPage={setPage} /></>
}

function Bans({ group, name, open, patch }: { group: Group; name: (c: string) => string; open: (c: string) => void; patch: string }) {
  const [data, setData] = useState<Banned | null>(null), [show, setShow] = useState('ranked'), [page, setPage] = useState(0), size = fits(56, 340, 10)
  const load = useAction(async () => setData(await api.banned(group.id)))
  useEffect(() => { void load.run() }, [])
  if (!data) return load.problem ? <Problem>{load.problem}</Problem> : <p role="status">Loading…</p>
  const rows = show === 'ranked' ? data.ranked.map(([c, n]) => [c, `${n}% of games`] as const) : data.ours.map(([c, n]) => [c, `${n} of ${data.games} games`] as const)
  return <><Choice label="Whose bans" value={show} options={[['ranked', 'In ranked'], ['ours', 'By you']]} onChange={(v) => { setShow(v); setPage(0) }} />
    {rows.length ? <ul className="rows picks">{rows.slice(page * size, (page + 1) * size).map(([c, text]) => <li key={c}><button onClick={() => open(c)}><Face patch={patch} champion={c} name="" /><span><b>{name(c)}</b></span><span className="tag">{text}</span></button></li>)}</ul>
      : <p>{show === 'ranked' ? 'Bans are being collected with new ranked games. Come back later.' : 'No bans in your Flex games yet.'}</p>}
    <Pager page={page} pages={Math.ceil(rows.length / size)} onPage={setPage} /></>
}
