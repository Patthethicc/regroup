import { useEffect, useMemo, useState } from 'react'
import { api, type Group, type LiveStart, type LiveTeams, type Said, type Sheet } from './api.ts'
import type { Board } from './board.ts'
import { Dialog, Face, Loading, Pager, Problem, useAction, Views } from './bits.tsx'
import { SEATS } from './lineup.ts'

type View = 'teams' | 'facts' | 'chat'
const VIEWS: [View, string][] = [['teams', 'Champions'], ['facts', 'Facts'], ['chat', 'Ask']]
const NOBODY: LiveTeams = { ours: [], theirs: [], me: null }
const letters = (x: string) => x.toLowerCase().replace(/[^a-z]/g, '')

function read<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key)!) as T | null } catch { return null } }

/** Open it on a phone or second screen while playing. It knows the champions, never the match. */
export default function Live({ group, onBack }: { group: Group; onBack: () => void }) {
  const [start, setStart] = useState<LiveStart | null>(null)
  const load = useAction(async () => setStart(await api.live(group.id)))
  useEffect(() => { void load.run() }, [])
  if (!start) return <Loading title="In game" load={load} onBack={onBack} />
  return <Room {...{ group, start, onBack }} />
}

function Room({ group, start, onBack }: { group: Group; start: LiveStart; onBack: () => void }) {
  const key = `live:${group.id}`
  const [teams, setTeams] = useState<LiveTeams>(() => { const t = read<LiveTeams>(key); return t && Array.isArray(t.ours) && Array.isArray(t.theirs) ? t : NOBODY })
  const [view, setView] = useState<View>('teams')
  const [slot, setSlot] = useState<{ side: 'ours' | 'theirs'; i: number } | null>(null)
  const [sheets, setSheets] = useState<Sheet[]>([])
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
  const find = useAction(async () => { change(await api.findGame(group.id)); setView('facts') })
  const draft = read<Board>(`draft:${group.id}`), drafted = draft?.theirs?.some(Boolean)
  const same = sheets.map((s) => s.champion).join() === wanted
  const put = (c: string | null) => { const list = [...teams[slot!.side]]; if (c) list[Math.min(slot!.i, list.length)] = c; else list.splice(slot!.i, 1); change({ ...teams, [slot!.side]: list }) }
  const side = (which: 'ours' | 'theirs') => <ol aria-label={which === 'ours' ? 'Your team' : 'Their team'}>{Array.from({ length: 5 }, (_, i) => { const c = teams[which][i]
    return <li key={i}><button className="seat" disabled={!c && i > teams[which].length} onClick={() => setSlot({ side: which, i })}>{c ? <Face patch={start.patch} champion={c} name="" theirs={which === 'theirs'} now /> : <i className={`blank${which === 'theirs' ? ' them' : ''}`} />}<span><b>{c ? name(c) : which === 'ours' ? `Yours ${i + 1}` : `Enemy ${i + 1}`}</b>{c && c === teams.me && <small>you</small>}</span></button></li> })}</ol>
  return <div className="report parts live" data-view={view}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>In game</h1><p className="soft">Patch {start.patch}. It can't see your match.</p></header>
    <Views label="Parts of the match page" view={view} views={VIEWS} wide={{ teams: 'Everything' }} onView={setView} />
    <section data-part="teams" aria-label="Champions">
      {find.problem && <Problem>{find.problem}</Problem>}
      <div className="actions">{group.role !== 'viewer' && <button className="main" disabled={find.busy} onClick={() => find.run()}>{find.busy ? 'Looking…' : "I'm in a game"}</button>}
        {drafted && <button onClick={() => change({ ours: Object.values(draft!.ours), theirs: draft!.theirs.flatMap((e) => e?.champion ?? []), me: null })}>Use the draft board</button>}
        {(teams.ours.length > 0 || teams.theirs.length > 0) && <button onClick={() => change(NOBODY)}>Clear</button>}</div>
      <div className="sides">{side('ours')}{side('theirs')}</div>
      {teams.ours.length > 0 && <div className="row two"><label>You play<select value={teams.me ?? ''} onChange={(e) => change({ ...teams, me: e.target.value || null })}><option value="">Not set</option>{teams.ours.map((c) => <option key={c} value={c}>{name(c)}</option>)}</select></label></div>}
    </section>
    <section data-part="facts" aria-labelledby="v-facts"><h2 id="v-facts" className="not-phone">Facts</h2>
      {problem && <Problem>{problem}</Problem>}
      {!teams.theirs.length ? <p>Add their champions first.</p> : same ? <Facts sheets={sheets} patch={start.patch} /> : !problem && <p role="status">Loading…</p>}</section>
    <section data-part="chat" aria-labelledby="v-chat"><h2 id="v-chat" className="not-phone">Ask</h2>
      {!start.chat ? <p>{group.role === 'viewer' ? 'Viewers can read the facts. Players can also ask questions.' : "The chat isn't available right now. The facts work without it."}</p> : !teams.theirs.length ? <p>Add their champions first.</p> : <Chat key={wanted} {...{ group, teams }} foe={name(teams.theirs[0]!)} />}</section>
    {slot && <Picker start={start} teams={teams} now={teams[slot.side][slot.i] ?? null} title={slot.side === 'ours' ? 'Your team' : 'Their team'} name={name} onClose={() => setSlot(null)} onPick={put} />}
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
export function Facts({ sheets, patch }: { sheets: Sheet[]; patch: string }) {
  const [who, setWho] = useState(0), [at, setAt] = useState(1), s = sheets[who] ?? sheets[0]!, a = s.abilities[at], b = s.build
  return <>
    {sheets.length > 1 && <div className="faces" role="group" aria-label="Enemy champion">{sheets.map((x, i) => <button key={x.champion} aria-pressed={x === s} onClick={() => setWho(i)}><Face patch={patch} champion={x.champion} name="" theirs /><span>{x.name}</span></button>)}</div>}
    <p className="kda"><b>{s.name}</b>, {s.tags.join(' and ').toLowerCase()}{s.damage && `. Damage: ${s.damage[0]}% physical, ${s.damage[1]}% magic`}.</p>
    <Choice label="Ability" at={at} keys={[...s.abilities.map((x) => x.key), 'Tips']} onAt={setAt} />
    {!a && (s.tips.length ? <Tips key={s.champion} tips={s.tips} /> : <p>Riot has no tips for this one.</p>)}
    {a && <p><b>{a.name}</b>{a.cooldown && <span className="soft"> every {a.cooldown} s</span>}<br />{a.text}</p>}
    {b && sheets.length > 1 && <details><summary>What people build</summary><p>In {b.games} ranked games as {SEATS[b.seat]!.toLowerCase()}. Items: {b.items.map(([n, c]) => `${n} (${share(c, b.games)})`).join(', ')}. Main rune: {b.runes.map(([n, c]) => `${n} (${share(c, b.games)})`).join(', ')}. Common, not always best.</p></details>}
  </>
}
const Choice = ({ label, at, keys, onAt }: { label: string; at: number; keys: string[]; onAt: (i: number) => void }) =>
  <div className="choice" role="group" aria-label={label}>{keys.map((k, i) => <button key={k} aria-pressed={i === at} onClick={() => onAt(i)}>{k === 'Passive' ? <>P<span className="hidden">assive</span></> : k}</button>)}</div>
function Tips({ tips }: { tips: string[] }) {
  const [page, setPage] = useState(0)
  return <><p><b>Riot's tips against it</b><br />{tips[page]}</p><Pager page={page} pages={tips.length} onPage={setPage} /></>
}

function Chat({ group, teams, foe }: { group: Group; teams: LiveTeams; foe: string }) {
  const [talk, setTalk] = useState<Said[]>([]), [text, setText] = useState(''), [page, setPage] = useState(0)
  const ask = useAction(async (question: string) => { const { answer } = await api.askLive(group.id, teams, question, talk.slice(-6)); setTalk([...talk, { role: 'user', content: question }, { role: 'assistant', content: answer }]); setPage(talk.length / 2); setText('') })
  // The model needs a while to read five champions, so it starts before anybody asks.
  useEffect(() => { if (teams.theirs.length === 5) api.readyLive(group.id, teams).catch(() => {}) }, [])
  const starters = [`What should we watch for from ${foe}?`, 'Who on their team can start a fight?', 'Which of their abilities can I dodge?']
  return <>
    {ask.problem && <Problem>{ask.problem}</Problem>}
    <div role="status">{ask.busy ? <p>Thinking… The first answer can take a minute.</p> : talk[page * 2] && <div className="said"><p><b>{talk[page * 2]!.content}</b></p><p>{talk[page * 2 + 1]!.content}</p></div>}</div>
    <Pager page={page} pages={talk.length / 2} onPage={setPage} />
    {!talk.length && !ask.busy && <ul className="work">{starters.map((q) => <li key={q}><button onClick={() => ask.run(q)}>{q}</button></li>)}</ul>}
    <form onSubmit={(e) => { e.preventDefault(); void ask.run(text.trim()) }}><label htmlFor="question">Your question</label>
      <div className="row two"><input id="question" required maxLength={400} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} /><button className="main" disabled={ask.busy}>Ask</button></div></form>
    <p className="soft">Written by AI on this server, so check anything important. It doesn't see your match, and questions aren't saved.</p>
  </>
}
