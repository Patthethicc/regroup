import { useEffect, useMemo, useState } from 'react'
import { api, type ChampionPage, type DraftPage, type Group, type LiveStart, type LiveTeams, type Member, type Plan, type Sheet } from './api.ts'
import { Breakdown, checksOf, pct, Range, useSteps, type State } from './advice.tsx'
import { empty, ROLES, SEAT_NAMES, seatsFor, toolsFor, type Board, type Seat, type Tools } from './board.ts'
import { Choice as Tabs, Dialog, Face, Loading, Pager, phone, Problem, tall, useAction, Views } from './bits.tsx'
import { SEATS } from './lineup.ts'
import { Items, Runes, useHelp, type Foe } from './plans.tsx'
import { assignEnemyRoles } from './pregame/draft/suggest.ts'
import { Chat } from './Ripple.tsx'

type View = 'items' | 'runes' | 'facts' | 'chat'
const VIEWS: [View, string][] = [['items', 'Items'], ['runes', 'Runes'], ['facts', 'Enemies'], ['chat', 'Ask']]
const NOBODY: LiveTeams = { ours: [], theirs: [], me: null }
const letters = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '')

function read<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key)!) as T | null } catch { return null } }

/** Open it on a phone or second screen while playing. It knows the champions, never the match. */
export default function Live({ group, members, onBack }: { group: Group; members: Member[]; onBack: () => void }) {
  const [start, setStart] = useState<LiveStart | null>(null)
  const load = useAction(async () => setStart(await api.live(group.id)))
  useEffect(() => { void load.run() }, [])
  if (!start) return <Loading title="In game" load={load} onBack={onBack} />
  return <Room {...{ group, members, start, onBack }} />
}

/** Who is in which role: as drafted, or else the likeliest five together. */
function seated(teams: LiveTeams, tools: Tools | null): { ours: Partial<Record<Seat, string>>; foes: Foe[] } {
  const known = (c: string) => ROLES[teams.seats?.[c] ?? -1], ours: Partial<Record<Seat, string>> = {}
  const guess = teams.ours.every(known) ? null : tools ? seatsFor(empty(), teams.ours, tools) : ROLES
  teams.ours.forEach((c, i) => { ours[guess ? guess[i]! : known(c)!] = c })
  const picks = teams.theirs.map((c) => ({ champion: c, ...(known(c) ? { role: known(c) } : {}) }))
  return { ours, foes: tools ? assignEnemyRoles(picks, tools.model) : teams.theirs.map((c, i) => ({ champion: c, role: known(c) ?? ROLES[i]!, sure: !!known(c) })) }
}

function Room({ group, members, start, onBack }: { group: Group; members: Member[]; start: LiveStart; onBack: () => void }) {
  const key = `live:${group.id}`
  const [teams, setTeams] = useState<LiveTeams>(() => { const t = read<LiveTeams>(key); return t && Array.isArray(t.ours) && Array.isArray(t.theirs) ? t : NOBODY })
  const [view, setView] = useState<View>('items'), [editing, setEditing] = useState(!teams.ours.length), [apart, setApart] = useState(false), [tab, setTab] = useState('runes')
  const [slot, setSlot] = useState<{ side: 'ours' | 'theirs'; i: number } | null>(null)
  const [sheets, setSheets] = useState<Sheet[]>([]), [enemy, setEnemy] = useState<string | null>(null)
  const [page, setPage] = useState<DraftPage | null>(null), [plans, setPlans] = useState<Plan[]>([])
  const name = (c: string) => start.champions.find(([id]) => id === c)?.[1] ?? c
  const change = (t: LiveTeams) => { const next = { ...t, me: t.me && t.ours.includes(t.me) ? t.me : null }; setTeams(next); try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* private browsing */ } }
  const [problem, setProblem] = useState<string | null>(null)
  const wanted = teams.theirs.join()
  useEffect(() => {
    if (!teams.theirs.length) return
    let on = true // a newer change makes an older answer useless
    setProblem(null)
    api.sheet(group.id, teams.theirs).then((s) => on && setSheets(s), (e: Error) => on && setProblem(e.message))
    return () => { on = false }
  }, [wanted])
  // The win chance and the roles come from the draft numbers. Without them the rest still works.
  useEffect(() => { api.drafts(group.id).then(setPage, () => {}); api.champions(group.id).then((c) => setPlans(c.plans), () => {}) }, [])
  const tools = useMemo(() => (page?.tables ? toolsFor(page, members) : null), [page, members]), { ours, foes } = useMemo(() => seated(teams, tools), [teams, tools])
  const draft = read<Board>(`draft:${group.id}`), drafted = !!draft?.theirs?.some(Boolean) || Object.keys(draft?.ours ?? {}).length > 0
  // The people are only known when these five are the ones on the draft board.
  const seats = ROLES.filter((s) => ours[s]), fromBoard = drafted && seats.every((s) => draft!.ours[s] === ours[s]), you = members.find((m) => m.you)?.id
  const seat = seats.find((s) => ours[s] === teams.me) ?? seats[0], mine = seat && ours[seat]!
  const playerOf = (s: Seat) => (fromBoard ? draft!.players[s] : ours[s] === teams.me ? you : null) ?? null
  const board = useMemo<Board>(() => ({ ...empty(), side: teams.side ?? 'blue', ours, players: Object.fromEntries(seats.map((s) => [s, playerOf(s)])), order: fromBoard ? draft!.order : seats, theirs: ROLES.map((_, i) => foes[i] ? { champion: foes[i].champion, role: foes[i].role } : null) }), [ours, foes])
  const state = useMemo(() => tools?.state(board) ?? null, [board, tools])
  const made = useMemo(() => [...board.order.flatMap((role) => (ours[role] ? [{ ours: true, champion: ours[role], role }] : [])), ...foes.map((f) => ({ ours: false, champion: f.champion, role: f.role }))], [board])
  const steps = useSteps(tools, state, made), last = steps?.at(-1), chance = last && !last.noData ? last.after : null
  const use = (t: LiveTeams) => { change(t); setEditing(!t.ours.length); setView('items') }
  const find = useAction(async () => { use(await api.findGame(group.id)); setView('facts') })
  const same = sheets.map((s) => s.champion).join() === wanted
  const put = (c: string | null) => { const list = [...teams[slot!.side]]; if (c) list[Math.min(slot!.i, list.length)] = c; else list.splice(slot!.i, 1); change({ ...teams, [slot!.side]: list, seats: undefined }) }
  const side = (which: 'ours' | 'theirs') => <ol aria-label={which === 'ours' ? 'Your team' : 'Their team'}>{Array.from({ length: 5 }, (_, i) => { const c = teams[which][i]
    return <li key={i}><button className="seat" disabled={!c && i > teams[which].length} onClick={() => setSlot({ side: which, i })}>{c ? <Face patch={start.patch} champion={c} name="" theirs={which === 'theirs'} now /> : <i className={`blank${which === 'theirs' ? ' them' : ''}`} />}<span><b>{c ? name(c) : which === 'ours' ? `Yours ${i + 1}` : `Enemy ${i + 1}`}</b>{c && c === teams.me && <small>you</small>}</span></button></li> })}</ol>
  const small = phone(), asked = { ours: teams.ours, theirs: teams.theirs, me: teams.me, seats: teams.seats }
  const runes = mine && seat && <Mine {...{ group, seat, foes, name }} champion={mine} part="runes" />
  const tips = mine && seat && <Tips key={mine + seat} {...{ group, seat, name, plans, tools, state }} champion={mine} player={playerOf(seat)} members={members} page={page} foe={same ? sheets.find((s) => s.champion === foes.find((f) => f.role === seat)?.champion) : undefined} />
  return <div className="report parts live" data-view={small ? view : undefined}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>In game</h1><p className="soft">Patch {start.patch}. It can't see your match.</p>
      <div className="actions">{group.role !== 'viewer' && <button className={editing ? 'main' : ''} disabled={find.busy} onClick={() => find.run()}>{find.busy ? 'Looking…' : "I'm in a game"}</button>}
        {drafted && !fromBoard && <button onClick={() => { const five = tools ? assignEnemyRoles(tools.state(draft!).theirPicks, tools.model) : []; use({ ours: ROLES.flatMap((s) => draft!.ours[s] ?? []), theirs: draft!.theirs.flatMap((e) => e?.champion ?? []), me: null, side: draft!.side, seats: Object.fromEntries([...ROLES.flatMap((s, i) => (draft!.ours[s] ? [[draft!.ours[s], i]] : [])), ...five.map((f) => [f.champion, ROLES.indexOf(f.role)])]) as Record<string, number> }) }}>Use the draft board</button>}
        {!editing && <button onClick={() => setEditing(true)}>Change champions</button>}</div></header>
    {find.problem && <div className="edit"><Problem>{find.problem}</Problem></div>}
    {editing ? <section className="edit" aria-label="Champions"><p>Add both teams, or press “I'm in a game” once yours has started.</p><div className="sides">{side('ours')}{side('theirs')}</div>
      <div className="actions">{teams.ours.length > 0 && <button className="main" onClick={() => setEditing(false)}>Open the plans</button>}{(teams.ours.length > 0 || teams.theirs.length > 0) && <button onClick={() => { change(NOBODY); setEditing(true) }}>Clear</button>}</div></section>
      : <><ol className="lineup-strip" aria-label="Your team">{seats.map((s) => { const c = ours[s]!, foe = foes.find((f) => f.role === s), who = members.find((m) => m.id === playerOf(s))?.name
        return <li key={s}><button className="card5" aria-pressed={s === seat} onClick={() => change({ ...teams, me: c })}><img src={tall(c)} alt="" /><small>{SEAT_NAMES[s]}{who && `, ${who}`}</small><b>{name(c)}</b></button>
          {foe && <button className="foe" aria-label={`Look up ${name(foe.champion)}`} onClick={() => { setEnemy(foe.champion); setView('facts'); if (!small) document.getElementById('v-facts')?.scrollIntoView({ block: 'start' }) }}><Face patch={start.patch} champion={foe.champion} name="" theirs now /><span>{name(foe.champion)}</span></button>}</li> })}</ol>
        {tools && <div className="track"><p className="chance" role="status">{chance ? <><b>{pct(chance.win)}</b> to win <span className="sure"><Range of={chance} /></span><span className="score" aria-hidden="true"><i style={{ width: `${chance.win}%` }} /><em style={{ left: `${chance.low}%`, right: `${100 - chance.high!}%` }} /></span><b className="lost not-phone" aria-hidden="true">{pct(100 - chance.win)}</b></> : last?.noData ? 'No win chance: one of these champions is too rare in its role.' : 'Working it out…'}</p>
          {chance && <button onClick={() => setApart(true)}>Breakdown</button>}</div>}</>}
    {small && !editing && <Views label="Parts of the match page" view={view} views={VIEWS} onView={setView} />}
    {!editing && mine && seat && <><section data-part="items" aria-labelledby="v-items"><h2 id="v-items">What to buy <span className="soft">{name(mine)} {SEAT_NAMES[seat].toLowerCase()}</span></h2><Mine {...{ group, seat, foes, name }} champion={mine} part="items" /></section>
      <section data-part="runes" aria-labelledby="v-runes"><h2 id="v-runes" className="hidden">Runes and tips</h2><Tabs label="Show" value={tab} onChange={setTab} options={[['runes', 'Runes'], ['tips', 'Tips']]} />{tab === 'runes' ? runes : tips}</section></>}
    {(!small || !editing) && <><section data-part="facts" aria-labelledby="v-facts"><h2 id="v-facts">Their champions</h2>
      {problem && <Problem>{problem}</Problem>}
      {!teams.theirs.length ? <p>Add their champions first.</p> : same ? <Facts sheets={sheets} patch={start.patch} chosen={enemy} onChoose={setEnemy} /> : !problem && <p role="status">Loading…</p>}</section>
    <section data-part="chat" aria-labelledby="v-chat"><h2 id="v-chat" className="not-phone">Ask Ripple</h2>
      {!start.chat ? <p>{group.role === 'viewer' ? 'Viewers can read the facts. Players can also ask questions.' : "The chat isn't available right now. The facts work without it."}</p> : <Chat {...{ group }} teams={asked} starters={starters(teams, name)} />}</section></>}
    {apart && steps && tools && <Dialog title="Where the chance comes from" onClose={() => setApart(false)}>{(close) => <><Breakdown {...{ tools, steps, foes }} /><p className="soft">Points for you. Minus means it helps them. Runes and items aren't counted.</p><div className="actions"><button onClick={close}>Close</button></div></>}</Dialog>}
    {slot && <Picker start={start} teams={teams} now={teams[slot.side][slot.i] ?? null} title={slot.side === 'ours' ? 'Your team' : 'Their team'} name={name} onClose={() => setSlot(null)} onPick={put} />}
  </div>
}

function Mine({ group, champion, seat, foes, name, part }: { group: Group; champion: string; seat: Seat; foes: Foe[]; name: (c: string) => string; part: 'runes' | 'items' }) {
  const { help, problem, again } = useHelp(group)
  if (problem) return <><Problem>{problem}</Problem><button onClick={again}>Try again</button></>
  if (!help) return <p role="status">Loading…</p>
  return part === 'runes' ? <Runes key={champion + seat} {...{ help, champion, seat, foes, name }} /> : <Items key={champion + seat} {...{ group, help, champion, seat, foes, name }} />
}

/** What to keep in mind: the lane, what the team needs, their own record and habit, and the group's plan. */
function Tips({ group, champion, seat, foe, name, player, members, page, plans, tools, state }: { group: Group; champion: string; seat: Seat; foe?: Sheet; name: (c: string) => string; player: string | null; members: Member[]; page: DraftPage | null; plans: Plan[]; tools: Tools | null; state: State | null }) {
  const { help } = useHelp(group), [about, setAbout] = useState<ChampionPage | null>(null)
  useEffect(() => { let on = true; api.champion(group.id, champion).then((p) => on && setAbout(p), () => {}); return () => { on = false } }, [])
  const i = ROLES.indexOf(seat), plan = plans.find((p) => p.champion === champion && p.seat === i), work = player && help?.work[player], who = members.find((m) => m.id === player)
  const own = player ? page?.players[player]?.find((r) => r.champion === champion && r.role === seat) : undefined, pro = about?.pros.find((p) => p.seat === i)?.by[0]
  const needs = tools && state ? checksOf(tools, state).filter((c) => c.state === 'warn' && (!c.role || c.role === seat)) : []
  return <div className="tip-list">
    {foe && foe.tips.length > 0 && <><h3>Into {foe.name}</h3><ul className="plain">{foe.tips.slice(0, phone() ? 1 : 3).map((t) => <li key={t}>{t}</li>)}</ul></>}
    <h3>What your team needs</h3>{!tools ? <p>This needs more ranked games first.</p> : needs.length ? <ul className="plain">{needs.map((c) => <li key={c.text}>{c.text}</li>)}</ul> : <p>Nothing stands out in your five.</p>}
    {who && <><h3>{who.you ? 'You' : who.name} on {name(champion)}</h3><p>{own ? `Won ${own.wins} of ${own.games} with this group.` : "Hasn't played it here in this group's games."}{work && <> To work on: {work}</>}</p></>}
    <h3>Your plan</h3>{plan ? <p className="plan">{plan.text}</p> : <p className="soft">Nothing written yet. You can write one under Champions.</p>}
    {pro && <p>To see it played well, look up <b>{pro[0]}</b>, who picked it {pro[1]} {pro[1] === 1 ? 'time' : 'times'} in the last year.</p>}
  </div>
}

function Picker({ start, teams, now, title, name, onClose, onPick }: { start: LiveStart; teams: LiveTeams; now: string | null; title: string; name: (c: string) => string; onClose: () => void; onPick: (c: string | null) => void }) {
  const [text, setText] = useState(''), typed = letters(text)
  const found = useMemo(() => start.champions.filter(([id, n]) => (id === now || (!teams.ours.includes(id) && !teams.theirs.includes(id))) && (letters(n).includes(typed) || letters(id).includes(typed)))
    .sort((a, b) => +letters(b[1]).startsWith(typed) - +letters(a[1]).startsWith(typed)).slice(0, 15), [typed])
  return <Dialog title={title} onClose={onClose}>{(close) => { const choose = (c: string | null) => { onPick(c); close() }
    return <form onSubmit={(e) => { e.preventDefault(); if (typed && found[0]) choose(found[0][0]) }}>
      <label htmlFor="live-champion">Champion</label><input id="live-champion" type="search" autoComplete="off" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <ul className="grid" aria-label="Champions">{found.map(([c, n]) => <li key={c}><button type="button" onClick={() => choose(c)}><Face patch={start.patch} champion={c} name="" now /><span>{n}</span></button></li>)}</ul>
      {!found.length && <p>No free champion with that name.</p>}
      <div className="actions">{now && <button type="button" onClick={() => choose(null)}>Take {name(now)} out</button>}<button type="button" onClick={close}>Close</button></div></form> }}</Dialog>
}

const share = (n: number, of: number) => `${Math.round((100 * n) / of)}%`
export function Facts({ sheets, patch, chosen, onChoose }: { sheets: Sheet[]; patch: string; chosen?: string | null; onChoose?: (c: string) => void }) {
  const [at, setAt] = useState(1), s = sheets.find((x) => x.champion === chosen) ?? sheets[0]!, a = s.abilities[at], b = s.build
  return <>
    {sheets.length > 1 && <div className="faces" role="group" aria-label="Enemy champion">{sheets.map((x) => <button key={x.champion} aria-pressed={x === s} onClick={() => onChoose?.(x.champion)}><Face patch={patch} champion={x.champion} name="" theirs /><span>{x.name}</span></button>)}</div>}
    <p className="kda"><b>{s.name}</b>, {s.tags.join(' and ').toLowerCase()}{s.damage && `. Damage: ${s.damage[0]}% physical, ${s.damage[1]}% magic`}.</p>
    <Choice label="Ability" at={at} keys={[...s.abilities.map((x) => x.key), 'Tips']} onAt={setAt} />
    {!a && (s.tips.length ? <Riots key={s.champion} tips={s.tips} /> : <p>Riot has no tips for this one.</p>)}
    {a && <p><b>{a.name}</b>{a.cooldown && <span className="soft"> every {a.cooldown} s</span>}<br />{a.text}</p>}
    {b && sheets.length > 1 && <details><summary>What people build</summary><p>In {b.games} ranked games as {SEATS[b.seat]!.toLowerCase()}. Items: {b.items.map(([n, c]) => `${n} (${share(c, b.games)})`).join(', ')}. Main rune: {b.runes.map(([n, c]) => `${n} (${share(c, b.games)})`).join(', ')}. Common, not always best.</p></details>}
  </>
}
const Choice = ({ label, at, keys, onAt }: { label: string; at: number; keys: string[]; onAt: (i: number) => void }) =>
  <div className="choice" role="group" aria-label={label}>{keys.map((k, i) => <button key={k} aria-pressed={i === at} onClick={() => onAt(i)}>{k === 'Passive' ? <>P<span className="hidden">assive</span></> : k}</button>)}</div>
function Riots({ tips }: { tips: string[] }) {
  const [page, setPage] = useState(0)
  return <><p><b>Riot's tips against it</b><br />{tips[page]}</p><Pager page={page} pages={tips.length} onPage={setPage} /></>
}

/** Questions that fit what is known about the game. */
function starters({ me, theirs }: LiveTeams, name: (c: string) => string): string[] {
  if (me && theirs.length) return [`Which runes for ${name(me)} here?`, `How do I play ${name(me)} into this team?`, 'Who starts their fights?']
  if (me) return [`Which runes for ${name(me)}?`, `Who counters ${name(me)}?`, `Who goes well with ${name(me)}?`]
  if (theirs.length) return [`How do we counter ${name(theirs[0]!)}?`, 'Who starts their fights?', 'What do we buy against them?']
  return ['Who counters Yasuo?', 'Best support for Jinx?', 'What do I do when I lose lane?']
}
