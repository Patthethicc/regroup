import { lazy, Suspense, useEffect, useState } from 'react'
import { api, type Game, type Group, type Member, type Role, type Team } from './api.ts'
import { Banner, Dialog, Pager, phone, Problem, splashOf, useAction, Views } from './bits.tsx'
import { Games } from './Games.tsx'
import { Player, Players, Wall } from './Player.tsx'
import { Review } from './Review.tsx'
import { Trends } from './Trends.tsx'
import { Teams } from './Teams.tsx'
import { RecapSettings } from './Recaps.tsx'

// Its numbers and formulas are only fetched when somebody opens it.
const Draft = lazy(() => import('./Draft.tsx'))

const Lineup = lazy(() => import('./Lineup.tsx'))
const Scouting = lazy(() => import('./Scouting.tsx'))
const Live = lazy(() => import('./Live.tsx'))
const Champions = lazy(() => import('./Champions.tsx'))

const ROLE_NAMES: Record<Role, string> = { owner: 'Owner', coach: 'Coach', player: 'Player', viewer: 'Viewer' }
const PAGE = phone() ? 4 : 6
// The first two are buttons at the bottom of a phone, so only larger screens show them here.
const PAGES = [['', 'Games'], ['players', 'Players'], ['trends', 'Trends'], ['champions', 'Champions'], ['lineup', 'Lineups'], ['draft', 'Draft'], ['live', 'In game'], ['scouting', 'Scouting']] as const
type View = 'games' | 'players' | 'teams' | 'people' | 'invite'

/** Phones show one part at a time, picked with the buttons at the bottom. Larger screens show everything. */
export function GroupPage({ group, onCreated }: { group: Group; onCreated: (g: Group) => void }) {
  const [view, setView] = useState<View>('games')
  const [data, setData] = useState<{ members: Member[]; teams: Team[] } | null>(null)
  const [riotId, setRiotId] = useState(false)
  const [adding, setAdding] = useState(false)
  const [remove, setRemove] = useState<Member | null>(null)
  const [open, setOpen] = useState(location.hash.slice(1)) // "trends" or a game's ID, so the phone's back button works
  useEffect(() => { const follow = () => { setOpen(location.hash.slice(1)); window.scrollTo?.(0, 0) }; addEventListener('hashchange', follow); return () => removeEventListener('hashchange', follow) }, [])
  const go = (to: string) => { location.hash = to }
  const [at, setPage] = useState(0)
  const [newest, setNewest] = useState<Game>()
  const refresh = async () => { const [members, teams] = await Promise.all([api.members(group.id), api.teams(group.id)]); setData({ members, teams }) }
  const load = useAction(refresh)
  useEffect(() => { void load.run() }, [])
  const show = (to: View) => { setView(to); window.scrollTo?.(0, 0) }
  const views: [View, string][] = [['games', 'Games'], ['players', 'Players'], ['teams', 'Teams'], ['people', 'People'], ...(group.role === 'owner' ? [['invite', 'Invite'] as [View, string]] : [])]
  const you = data?.members.find((m) => m.you)

  if (!data) return <div className="group"><h1>{group.name}</h1>{load.problem
    ? <div><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></div> : <p role="status">Loading the group…</p>}</div>
  const here = open.startsWith('player') ? 'players' : PAGES.some(([p]) => p === open) ? open : ''
  const nav = <nav className={`pages${open ? ' inside' : ''}`} aria-label="Pages">{PAGES.map(([p, name], i) => <a key={p} href={`#${p}`} className={i < 2 ? 'not-phone' : undefined} aria-current={here === p ? 'page' : undefined}>{name}</a>)}</nav>
  const inner = inside()
  if (inner) return <>{nav}{inner}</>

  function inside() {
  if (!data) return null
  if (open === 'players') return <Players group={group} onBack={() => go('')} onOpen={go} />
  if (open.startsWith('player/')) return <Player key={open} group={group} person={open.slice(7)} onBack={() => go('players')} onOpen={go} />
  if (open === 'trends') return <Trends group={group} onBack={() => go('')} onOpen={go} />
  if (open === 'draft') return <Suspense fallback={<p role="status">Opening the draft board…</p>}><Draft group={group} members={data.members} teams={data.teams} onBack={() => go('')} /></Suspense>
  const page = { group, members: data.members, onBack: () => go('') }
  if (open === 'lineup') return <Suspense fallback={<p role="status">Loading…</p>}><Lineup {...page} teams={data.teams} /></Suspense>
  if (open === 'scouting') return <Suspense fallback={<p role="status">Loading…</p>}><Scouting {...page} /></Suspense>
  if (open === 'live') return <Suspense fallback={<p role="status">Loading…</p>}><Live {...page} /></Suspense>
  if (open === 'champions') return <Suspense fallback={<p role="status">Loading…</p>}><Champions {...page} /></Suspense>
  if (/^[A-Z0-9]+_\w+$/.test(open)) return <Review key={open} group={group} game={open} onBack={() => go('')} />
  return null
  }
  const canEdit = group.role === 'owner' || group.role === 'coach'
  const people = [...data.members].sort((a, b) => +b.you - +a.you), pages = Math.ceil(people.length / PAGE)
  return <><div className="group" data-view={view}>
    <Banner art={newest?.star ? splashOf(newest.star) : undefined}><h1>{group.name}</h1>
      {newest && <div className="newest"><p>Last game: <b>{newest.won ? 'won' : 'lost'} {newest.kills} to {newest.deaths}</b></p>{newest.reviewed && <button className="main" onClick={() => go(newest.id)}>Review it</button>}</div>}</Banner>
    {nav}
    <Views label="Group pages" view={view} views={views} wide={{ games: 'Games and players', teams: 'Teams and people' }} onView={show} />
    {you && !you.riot_id && <p className="todo"><span>Add your Riot ID so your games can be found and you can be picked for a team.</span><button className="main" onClick={() => setRiotId(true)}>Add Riot ID</button></p>}
    <section data-part="games" aria-labelledby="games"><Games group={group} onOpen={go} onNewest={setNewest} /></section>
    <section data-part="players" aria-labelledby="players"><h2 id="players">Players</h2><Wall group={group} onOpen={go} /></section>
    <section data-part="teams" aria-label="Teams">
      <Teams group={group} {...data} onChanged={refresh} onLineups={() => go('lineup')} />
    </section>
    <section data-part="people" aria-labelledby="people">
      <div className="pick"><h2 id="people">People <span className="soft">{data.members.length}</span></h2>{canEdit && <button onClick={() => setAdding(true)}>Add by Riot ID</button>}</div>
      <ul className="members">{people.slice(at * PAGE, (at + 1) * PAGE).map((m) => <li key={m.id}>
        <div className="name"><b>{m.riot_checked ? <a href={`#player/${m.id}`}>{m.name}</a> : m.name}</b>{m.you && ' (you)'}<br /><span className="soft">{m.riot_id ?? 'No Riot ID yet'}{m.riot_id && !m.riot_checked && ', not checked yet'}{!m.joined && <><br />Not signed in yet</>}</span></div>
        <div className="side">{m.joined && <span className="soft">{ROLE_NAMES[m.role]}</span>}{(m.joined ? group.role === 'owner' && !m.you && m.role !== 'owner' : canEdit) && <button onClick={() => setRemove(m)}>Remove<span className="hidden"> {m.name}</span></button>}{m.you && m.riot_id && <button onClick={() => setRiotId(true)}>Change Riot ID</button>}{m.you && !m.riot_id && <button onClick={() => setRiotId(true)}>Add Riot ID</button>}</div>
      </li>)}</ul>
      <Pager page={at} pages={pages} onPage={setPage} />
      <details><summary>Create another group</summary><CreateGroup onCreated={onCreated} /></details>
    </section>
    {group.role === 'owner' && <Invite group={group} />}
    {adding && <AddFriends group={group} onClose={() => { setAdding(false); void refresh() }} />}
    {remove && <RemoveFriend group={group} person={remove} onClose={() => setRemove(null)} onDone={async () => { await refresh(); setRemove(null) }} />}
    {riotId && you && <RiotIdForm now={you.riot_id ?? ''} onClose={() => setRiotId(false)} onSaved={async () => { await refresh(); setRiotId(false) }} />}
  </div></>
}

function AddFriends({ group, onClose }: { group: Group; onClose: () => void }) {
  const [text, setText] = useState('')
  const [added, setAdded] = useState(0)
  const [often, setOften] = useState<{ riot_id: string; games: number }[]>([])
  useEffect(() => { api.suggestions(group.id).then(setOften, () => {}) }, [])
  const listed = text.split('\n').map((x) => x.trim())
  const save = useAction(async () => {
    const lines = text.split('\n').map((x) => x.trim()).filter(Boolean)
    for (const [i, line] of lines.entries()) {
      try { await api.addFriend(group.id, line) } catch (e) { setText(lines.slice(i).join('\n')); throw new Error(`${line}: ${(e as Error).message}`) }
      setAdded((n) => n + 1)
    }
    onClose()
  })
  return <Dialog title="Add friends by Riot ID" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
    {save.problem && <Problem>{save.problem}</Problem>}
    {added > 0 && <p role="status">{added} added.</p>}
    <label htmlFor="friends">Riot IDs, one on each line</label>
    <textarea id="friends" required rows={6} maxLength={600} autoCapitalize="none" spellCheck={false} autoFocus aria-describedby="friends-help" value={text} onChange={(e) => setText(e.target.value)} />
    {often.some((o) => !listed.includes(o.riot_id)) && <div className="often"><b>Often on your side</b>{often.filter((o) => !listed.includes(o.riot_id)).map((o) => <button key={o.riot_id} type="button" onClick={() => setText([...listed.filter(Boolean), o.riot_id].join('\n'))}>{o.riot_id}, {o.games} games</button>)}</div>}
    <p id="friends-help" className="soft">Their games count straight away. When they join through an invite and save the same Riot ID, it links to their Discord account.</p>
    <div className="actions"><button className="main" disabled={save.busy}>Add</button><button type="button" onClick={close}>Close</button></div>
  </form>}</Dialog>
}

function RemoveFriend({ group, person, onClose, onDone }: { group: Group; person: Member; onClose: () => void; onDone: () => Promise<void> }) {
  const remove = useAction(async () => { await api.removeFriend(group.id, person.id); await onDone() })
  return <Dialog title={`Remove ${person.name}?`} onClose={onClose}>{(close) => <>
    {remove.problem && <Problem>{remove.problem}</Problem>}
    <p>They leave this group and its teams. {person.joined ? 'They can come back with a new invite.' : `You can add ${person.riot_id} again later.`}</p>
    <div className="actions"><button className="danger" disabled={remove.busy} onClick={() => remove.run()}>Remove</button><button autoFocus onClick={close}>Cancel</button></div></>}</Dialog>
}

function RiotIdForm({ now, onClose, onSaved }: { now: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [riotId, setRiotId] = useState(now)
  const save = useAction(async () => { await api.setRiotId(riotId); await onSaved() })
  return <Dialog title="Your Riot ID" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
    {save.problem && <Problem>{save.problem}</Problem>}
    <label htmlFor="riot-id">Riot ID</label>
    <input id="riot-id" required maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus aria-describedby="riot-help" value={riotId} onChange={(e) => setRiotId(e.target.value)} />
    <p id="riot-help" className="soft">Name and tag, like Name#TAG. Everyone in your groups can see it.</p>
    <div className="actions"><button className="main" disabled={save.busy}>Save</button><button type="button" onClick={close}>Cancel</button></div>
  </form>}</Dialog>
}

function Invite({ group }: { group: Group }) {
  const [role, setRole] = useState<Role>('player')
  const [link, setLink] = useState<{ url: string; until: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const make = useAction(async () => {
    const made = await api.invite(group.id, role)
    setCopied(false)
    setLink({ url: made.url, until: new Date(made.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) })
  })
  const copy = useAction(async () => {
    try { await navigator.clipboard.writeText(link!.url) } catch { throw new Error("Couldn't copy. Select the link and copy it yourself.") }
    setCopied(true)
  })
  return <section data-part="invite" aria-labelledby="invite">
    <h2 id="invite">Invite someone</h2>
    <form onSubmit={(e) => { e.preventDefault(); void make.run() }}>
      <label htmlFor="role">They join as</label>
      <div className="row">
        <select id="role" value={role} onChange={(e) => { setRole(e.target.value as Role); setLink(null) }}>
          {(['player', 'coach', 'viewer'] as const).map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
        </select>
        <button className="main" disabled={make.busy}>Create invite link</button>
      </div>
    </form>
    {make.problem && <Problem>{make.problem}</Problem>}
    {link && <div className="link">
      <label htmlFor="link">Invite link</label>
      <div className="row"><input id="link" readOnly value={link.url} aria-describedby="link-help" onFocus={(e) => e.target.select()} /><button onClick={() => copy.run()}>Copy link</button></div>
      <p id="link-help" className="soft">Works once, until {link.until}. Send it only to the person you're inviting.</p>
      <p role="status">{copied && 'Copied.'}</p>
      {copy.problem && <Problem>{copy.problem}</Problem>}
    </div>}
    <RecapSettings group={group} />
  </section>
}

export function CreateGroup({ onCreated }: { onCreated: (g: Group) => void }) {
  const [name, setName] = useState('')
  const create = useAction(async () => onCreated(await api.createGroup(name)))
  return <form onSubmit={(e) => { e.preventDefault(); void create.run() }}>
    {create.problem && <Problem>{create.problem}</Problem>}
    <label htmlFor="group-name">Group name</label>
    <div className="row"><input id="group-name" required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /><button className="main" disabled={create.busy}>Create group</button></div>
  </form>
}
