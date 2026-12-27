import { useEffect, useMemo, useState } from 'react'
import { api, type Group, type Lineups, type Member, type Solo, type Team, type Together } from './api.ts'
import { Choice, Dialog, Face, Loading, Pager, fits, useAction, Views } from './bits.tsx'
import { betterSeats, candidates, championName, overlap, record, same, SEATS, sit, start, type Five } from './lineup.ts'

type View = 'lineup' | 'pairs' | 'trios' | 'solo'
const VIEWS: [View, string][] = [['lineup', 'Lineup'], ['pairs', 'Pairs'], ['trios', 'Trios'], ['solo', 'Solo Queue']]
const won = (r: { games: number; wins: number }) => `won ${r.wins} of ${r.games}`
const listed = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`)
type Props = { group: Group; members: Member[]; teams: Team[]; onBack: () => void }

export default function Lineup({ group, members, teams, onBack }: Props) {
  const [data, setData] = useState<{ lineups: Lineups; solo: Solo[] } | null>(null)
  const load = useAction(async () => { const [lineups, solo] = await Promise.all([api.lineups(group.id), api.solo(group.id)]); setData({ lineups, solo }) })
  useEffect(() => { void load.run() }, [])
  if (!data) return <Loading title="Lineups" load={load} onBack={onBack} />
  return <Room {...data} {...{ members, teams, onBack }} />
}

function Room({ lineups: d, solo, members, teams, onBack }: { lineups: Lineups; solo: Solo[] } & Omit<Props, 'group'>) {
  const [view, setView] = useState<View>('lineup')
  const [five, setFive] = useState<Five>(() => start(d, teams).map((x) => (members.some((m) => m.id === x) ? x : null)))
  const name = (id: string | null) => members.find((m) => m.id === id)?.name ?? 'Someone who left'
  const shared = { d, five, name }
  return <div className="report parts lineup" data-view={view}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>Lineups</h1><p className="soft">From {d.games} Ranked Flex games, {d.wins} won</p></header>
    <Views label="Parts of the lineups" view={view} views={VIEWS} wide={{ lineup: 'Lineup', pairs: 'Pairs and trios', solo: 'Solo Queue' }} onView={setView} />
    <section data-part="lineup" aria-label="Lineup"><Seats {...shared} members={members} onFive={setFive} /></section>
    <section data-part="pairs" aria-labelledby="l-pairs"><h2 id="l-pairs">Pairs</h2><Groups {...shared} rows={d.pairs} needed={d.needed} size="pair" /></section>
    <section data-part="trios" aria-labelledby="l-trios"><h2 id="l-trios">Trios</h2><Groups {...shared} rows={d.trios} needed={d.needed_trio} size="trio" /></section>
    <section data-part="solo" aria-labelledby="l-solo"><h2 id="l-solo">Solo Queue next to Flex</h2><SoloView {...{ d, solo, name }} /></section>
  </div>
}

type Shared = { d: Lineups; five: Five; name: (id: string | null) => string }

function Seats({ d, five, name, members, onFive }: Shared & { members: Member[]; onFive: (f: Five) => void }) {
  const [seat, setSeat] = useState<number | null>(null)
  const full = five.filter((x) => x !== null), swap = useMemo(() => betterSeats(d, five), [d, five]), both = overlap(d, five)
  const together = full.length === 5 && d.fives.find((f) => same(f.people, full))
  const spare = members.filter((m) => !five.includes(m.id))
  const drag = (id: string | null) => id ? { draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', id) } } : {}
  return <>
    <ol className="five" aria-label="Your five">{five.map((who, i) => { const r = record(d, who, i)
      return <li key={i} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData('text/plain'); e.preventDefault(); if (members.some((m) => m.id === id)) onFive(sit(five, i, id)) }}>
        <button {...drag(who)} onClick={() => setSeat(i)}><span className="lane">{SEATS[i]}</span><b>{who ? name(who) : 'Pick someone'}</b><small>{!who ? '' : r ? won(r) : 'never here'}</small></button></li> })}</ol>
    <div role="status">
      <p>{full.length < 5 ? 'Press a role to fill it.' : together ? <>These five <b>{won(together)}</b> together{together.games < 10 && ', too few to say much'}.</> : "These five haven't played Flex together yet."}</p>
      {both.length > 0 && <p>Shared champions: {both.slice(0, 3).map((o) => `${o.name} (${listed(o.people.map(name))})`).join(', ')}{both.length > 3 && ` and ${both.length - 3} more`}.</p>}
      {swap && <p>They have played more games as {swap.map((who, i) => who !== five[i] && `${name(who)} ${SEATS[i]!.toLowerCase()}`).filter(Boolean).join(', ')}. That's experience, not proof it's stronger. <button className="text" onClick={() => onFive(swap)}>Seat them that way</button></p>}
    </div>
    {spare.length > 0 && <div className="not-phone"><b>Not seated</b> <span className="soft">drag onto a role, or press the role</span><ul className="chips">{spare.map((m) => <li key={m.id} {...drag(m.id)}>{m.name}</li>)}</ul></div>}
    {seat !== null && <SeatForm {...{ d, five, name, members, seat }} onClose={() => setSeat(null)} onPick={(who) => { onFive(sit(five, seat, who)) }} />}
  </>
}

function SeatForm({ d, five, name, members, seat, onClose, onPick }: Shared & { members: Member[]; seat: number; onClose: () => void; onPick: (who: string | null) => void }) {
  const [page, setPage] = useState(0), order = candidates(d, seat).map((c) => c.person)
  const people = [...members].sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)), pages = Math.ceil(people.length / 5)
  return <Dialog title={SEATS[seat]!} onClose={onClose}>{(close) => <>
    <ul className="rows picks">{people.slice(page * 5, page * 5 + 5).map((m) => { const r = record(d, m.id, seat), at = five.indexOf(m.id)
      return <li key={m.id}><button aria-pressed={at === seat} onClick={() => { onPick(m.id); close() }}><span><b>{m.name}</b><small>{r ? `${won(r)}, mostly ${listed(r.champions.slice(0, 2).map((c) => c.champion_name))}` : 'No games here'}</small></span>{at >= 0 && at !== seat && <span className="tag">now {SEATS[at]!.toLowerCase()}{five[seat] && `, swaps with ${name(five[seat])}`}</span>}</button></li> })}</ul>
    <Pager page={page} pages={pages} onPage={setPage} />
    <div className="actions">{five[seat] && <button onClick={() => { onPick(null); close() }}>Leave it empty</button>}<button onClick={close}>Close</button></div></>}</Dialog>
}

function Groups({ d, five, name, rows, needed, size }: Shared & { rows: Together[]; needed: number; size: 'pair' | 'trio' }) {
  const [who, setWho] = useState('five'), [page, setPage] = useState(0), [open, setOpen] = useState<Together | null>(null)
  const SHOWN = fits(size === 'pair' ? 70 : 96, 400)
  const list = who === 'five' ? rows.filter((r) => r.people.every((p) => five.includes(p))) : rows, pages = Math.ceil(list.length / SHOWN), at = Math.min(page, Math.max(0, pages - 1))
  const clear = rows.some((r) => r.verdict)
  const said = (r: Together) => r.verdict ? `${r.verdict} than without them` : r.games < needed ? `needs ${needed} games` : 'no clear difference'
  return <>
    <Choice label={`Which ${size}s`} value={who} options={[['five', 'This lineup'], ['all', 'Everyone']]} onChange={(v) => { setWho(v); setPage(0) }} />
    {!clear && rows.length > 0 && <p>No {size} stands out from luck yet, so don't pick a team on these numbers.</p>}
    <ul className="rows">{list.slice(at * SHOWN, (at + 1) * SHOWN).map((r) => <li key={r.people.join()}><div>{size === 'pair' ? <button className="text" onClick={() => setOpen(r)}>{listed(r.people.map(name))}</button> : <b>{listed(r.people.map(name))}</b>}<br /><span className="tag">{said(r)}</span></div><span>{won(r)}</span></li>)}</ul>
    {!list.length && <p>None of them have played Flex together yet.</p>}
    <Pager page={at} pages={pages} onPage={setPage} />
    {open && <PairDetail {...{ d, name }} pair={open} onClose={() => setOpen(null)} />}
  </>
}

const shown = (x: number | null | undefined, unit: string) => (x == null ? 'No data' : unit ? `${x}${unit}` : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toLocaleString()}`)
function PairDetail({ d, name, pair, onClose }: Pick<Shared, 'd' | 'name'> & { pair: Together; onClose: () => void }) {
  const roles = d.roles.filter((r) => same(r.people, pair.people)).sort((a, b) => b.games - a.games), [at, setAt] = useState(0), r = roles[at]
  return <Dialog title={listed(pair.people.map(name))} onClose={onClose}>{(close) => <>
    {roles.length > 0 && <><label htmlFor="pair-roles">Roles</label><select id="pair-roles" value={at} onChange={(e) => setAt(+e.target.value)}>{roles.map((x, i) => <option key={i} value={i}>{x.people.map((p, k) => `${name(p)} ${SEATS[x.seats[k]!]!.toLowerCase()}`).join(', ')} ({x.games})</option>)}</select></>}
    {r && <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">Them</th><th scope="col">Others here</th></tr></thead><tbody>
      <tr><th scope="row">Kills they shared</th><td>{shown(r.kills, '%')}</td><td>{shown(r.others?.kills, '%')}</td></tr>
      <tr><th scope="row">Time near each other</th><td>{shown(r.close, '%')}</td><td>{shown(r.others?.close, '%')}</td></tr>
      <tr><th scope="row">Gold lead at 15, both lanes</th><td>{shown(r.gold, '')}</td><td>{shown(r.others?.gold, '')}</td></tr></tbody></table>}
    <p className="soft">Others are this group's games with different people in those two roles. {r && r.games < d.needed && `${r.games} games is too few to trust.`}</p>
    <div className="actions"><button onClick={close}>Close</button></div></>}</Dialog>
}

function SoloView({ d, solo, name }: { d: Lineups; solo: Solo[]; name: Shared['name'] }) {
  const [who, setWho] = useState(solo[0]?.person ?? ''), s = solo.find((x) => x.person === who)
  if (!s) return <p>Solo Queue games are read once an hour for everyone with a checked Riot ID. None are in yet.</p>
  const fresh = s.champions.filter(([, games, , here]) => games >= 3 && !here).slice(0, 4)
  return <>
    <div className="row two"><label>Player<select value={who} onChange={(e) => setWho(e.target.value)}>{solo.map((x) => <option key={x.person} value={x.person}>{name(x.person)}</option>)}</select></label></div>
    {s.seat !== null ? <><p>As {SEATS[s.seat]!.toLowerCase()}, {s.flex_games} Flex and {s.solo_games} Solo Queue games.</p>
      <table className="compare"><thead><tr><th scope="col"><span className="hidden">What</span></th><th scope="col">Flex</th><th scope="col">Solo</th></tr></thead><tbody>{s.numbers.map((n) => <tr key={n.label}><th scope="row">{n.label}</th><td>{n.flex}</td><td>{n.solo}</td></tr>)}</tbody></table></>
      : <p>Not enough games in the same role to compare: this needs 5 in both.</p>}
    <h3>Played in Solo Queue, not here</h3>
    {fresh.length ? <ul className="rows">{fresh.map(([c, games, wins]) => <li key={c}><span className="with-face"><Face patch={d.patch} champion={c} name="" /><b>{championName(c)}</b></span><span>{won({ games, wins })}</span></li>)}</ul> : <p>Nothing with 3 games or more.</p>}
  </>
}
