import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, type Group } from './api.ts'
import { SignIn } from './SignIn.tsx'
import { CreateGroup, GroupPage } from './GroupPage.tsx'
import { Shared } from './Share.tsx'
import { Account } from './Account.tsx'
import { How, Privacy } from './Pages.tsx'
import { Hero, Problem, ThemeButton, useAction } from './bits.tsx'

const CHOSEN = 'group'
const inviteInUrl = () => /^\/invite\/([\w-]+)$/.exec(location.pathname)?.[1] ?? null
const goHome = () => history.replaceState(null, '', '/')

type State = { name: 'loading' } | { name: 'failed'; message: string } | { name: 'out' } | { name: 'in'; user: string; groups: Group[] }

export function App() {
  const shared = /^\/share\/([\w-]+)$/.exec(location.pathname)?.[1]
  if (shared) return <Page><Shared token={shared} /></Page>
  if (location.pathname === '/privacy') return <Page><Privacy /></Page>
  if (location.pathname === '/how') return <Page><How /></Page>
  return <Home />
}

function Home() {
  const [state, setState] = useState<State>({ name: 'loading' })
  const [invite, setInvite] = useState(inviteInUrl)

  const load = async () => {
    try {
      const [me, groups] = await Promise.all([api.me(), api.groups()])
      setState({ name: 'in', user: me.name, groups })
    } catch (e) {
      setState(e instanceof ApiError && e.status === 401 ? { name: 'out' } : { name: 'failed', message: (e as Error).message })
    }
  }
  useEffect(() => { void load() }, [])

  const closeInvite = () => { goHome(); setInvite(null) }
  switch (state.name) {
    case 'loading': return <Page><p role="status">Loading…</p></Page>
    case 'failed': return <Page><Problem>{state.message}</Problem><button onClick={() => { setState({ name: 'loading' }); void load() }}>Try again</button></Page>
    case 'out': return <Page><SignIn invite={invite} onSignedIn={load} /></Page>
    case 'in': return <SignedIn {...state} invite={invite} closeInvite={closeInvite}
      onGroups={(groups) => setState({ ...state, groups })} onSignedOut={() => setState({ name: 'out' })} />
  }
}

function Page({ header, children }: { header?: ReactNode; children: ReactNode }) {
  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header className="top"><div className="top-in"><a className="brand" href="/">Regroup</a><div className="top-tools">{header}<ThemeButton /></div></div></header>
    <main id="main" tabIndex={-1}>{children}</main>
    <footer><nav aria-label="About"><a href="/how">How it works</a><a href="/privacy">Privacy</a></nav>Regroup isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</footer>
  </>
}

function SignedIn({ user, groups, invite, closeInvite, onGroups, onSignedOut }: {
  user: string; groups: Group[]; invite: string | null; closeInvite: () => void; onGroups: (t: Group[]) => void; onSignedOut: () => void
}) {
  const [chosen, setChosen] = useState(() => localStorage.getItem(CHOSEN))
  const group = groups.find((t) => t.id === chosen) ?? groups[0]
  const choose = (id: string) => { localStorage.setItem(CHOSEN, id); setChosen(id) }
  const add = (t: Group) => { onGroups([...groups.filter((x) => x.id !== t.id), t].sort((a, b) => a.name.localeCompare(b.name))); choose(t.id) }

  const header = <>
    {groups.length > 1 && group && <select aria-label="Group" value={group.id} onChange={(e) => choose(e.target.value)}>
      {groups.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>}
    {location.pathname === '/account' ? <a className="button quiet" href="/">Back</a> : <a className="button quiet" href="/account">Account</a>}
  </>

  return <Page header={header}>
    {location.pathname === '/account' ? <Account groups={groups} onSignedOut={() => { goHome(); onSignedOut() }} />
      : invite ? <AcceptInvite token={invite} user={user} onDone={(t) => { add(t); closeInvite() }} onSkip={closeInvite} />
      : group ? <GroupPage key={group.id} group={group} onCreated={add} />
      : <Hero><h1>Hi {user}, create your group</h1><p>You'll be its owner and can invite the others next. Then make teams of five from the people in it. If someone sent you an invite link, open that link instead.</p><CreateGroup onCreated={add} /></Hero>}
  </Page>
}

function AcceptInvite({ token, user, onDone, onSkip }: { token: string; user: string; onDone: (t: Group) => void; onSkip: () => void }) {
  const join = useAction(async () => onDone(await api.accept(token)))
  return <Hero>
    <h1>You've been invited to a group</h1>
    <p>You're signed in as {user}.</p>
    {join.problem && <Problem>{join.problem}</Problem>}
    <div className="row"><button className="main" disabled={join.busy} onClick={() => join.run()}>Join the group</button><button onClick={onSkip}>Not now</button></div>
  </Hero>
}
