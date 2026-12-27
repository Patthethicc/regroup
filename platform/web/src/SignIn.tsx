import { useEffect, useState } from 'react'
import { api, discordLogin } from './api.ts'
import { Hero, Problem, useAction } from './bits.tsx'

const PROBLEMS: Record<string, string> = {
  expired: 'That sign-in took too long or was started somewhere else. Try again.',
  cancelled: 'Sign-in was cancelled.',
  discord: "Discord didn't answer. Try again in a minute.",
  'not-invited': 'You need an invite. Ask the group owner for a link and open it here.',
}

export function SignIn({ invite, onSignedIn }: { invite: string | null; onSignedIn: () => void }) {
  const [options, setOptions] = useState<{ discord: boolean; development: boolean } | null>(null)
  const [name, setName] = useState('')
  const [problem] = useState(() => PROBLEMS[new URLSearchParams(location.search).get('problem') ?? ''])
  const load = useAction(async () => setOptions(await api.options()))
  const enter = useAction(async () => { await api.developmentLogin(name.trim()); onSignedIn() })
  useEffect(() => { void load.run(); if (location.search) history.replaceState(null, '', location.pathname) }, [])

  return <Hero>
    <h1>{invite ? "You've been invited to a group" : 'Review your games as a team'}</h1>
    <p>{invite ? 'Sign in to join.' : 'Sign in to see your groups. New here? Open the invite link from the group owner.'}</p>
    {problem && <Problem>{problem}</Problem>}
    {load.problem && <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></>}
    {options?.discord && <a className="button main" href={discordLogin(invite)}>Sign in with Discord</a>}
    {options && !options.discord && !options.development && <Problem>Sign-in isn't set up yet.</Problem>}
    {options?.development && <form onSubmit={(e) => { e.preventDefault(); void enter.run() }}>
      <h2>Development sign-in</h2>
      <p id="dev-help">Only on this computer. Use any name to act as that person.</p>
      {enter.problem && <Problem>{enter.problem}</Problem>}
      <label htmlFor="dev-name">Name</label>
      <div className="row"><input id="dev-name" aria-describedby="dev-help" required maxLength={30} pattern="[\w \-]+" value={name} onChange={(e) => setName(e.target.value)} /><button disabled={enter.busy}>Sign in</button></div>
    </form>}
  </Hero>
}
