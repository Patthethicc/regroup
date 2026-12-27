import { useEffect, useState } from 'react'
import { api, type Group, type Me } from './api.ts'
import { Dialog, Problem, useAction } from './bits.tsx'

/** Your Riot accounts, your groups and your data. */
export function Account({ groups, onSignedOut }: { groups: Group[]; onSignedOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null), [riotId, setRiotId] = useState(''), [leaving, setLeaving] = useState<Group | null>(null), [ending, setEnding] = useState(false)
  const refresh = async () => setMe(await api.me())
  const load = useAction(refresh)
  const add = useAction(async () => { setMe(await api.addAccount(riotId)); setRiotId('') })
  const remove = useAction(async (id: string) => { await api.removeAccount(id); await refresh() })
  const out = useAction(async () => { await api.logout(); onSignedOut() })
  useEffect(() => { void load.run() }, [])
  if (!me) return <div className="prose"><h1>Account</h1>{load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading…</p>}</div>
  const problem = add.problem ?? remove.problem ?? out.problem
  return <div className="prose">
    <h1>Account</h1>
    <p>Signed in as {me.name}. <button className="text" disabled={out.busy} onClick={() => out.run()}>Sign out</button></p>
    {problem && <Problem>{problem}</Problem>}
    <h2>Riot accounts</h2>
    {me.riot_id ? <p>Main account: <b>{me.riot_id}</b>{!me.riot_checked && ', not checked yet'}. You can change it under People in your group.</p> : <p>Add your main Riot ID under People in your group first.</p>}
    {me.accounts.length > 0 && <ul className="rows">{me.accounts.map((a) => <li key={a.id}><span>{a.riot_id}{!a.checked && <span className="tag"> not checked yet</span>}</span><button disabled={remove.busy} onClick={() => remove.run(a.id)}>Remove<span className="hidden"> {a.riot_id}</span></button></li>)}</ul>}
    {me.riot_id && <form onSubmit={(e) => { e.preventDefault(); void add.run() }}><label htmlFor="other">Another account of yours</label>
      <div className="row"><input id="other" required maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="other-help" value={riotId} onChange={(e) => setRiotId(e.target.value)} /><button disabled={add.busy}>Add</button></div>
      <p id="other-help" className="soft">Like Name#TAG. Flex games on it count as yours from now on.</p></form>}
    {groups.length > 0 && <><h2>Groups</h2><ul className="rows">{groups.map((g) => <li key={g.id}><span>{g.name}</span><button onClick={() => setLeaving(g)}>Leave<span className="hidden"> {g.name}</span></button></li>)}</ul></>}
    <h2>Your data</h2>
    <p>Get a file with everything stored about you, or delete your account. <a href="/privacy">What is stored</a></p>
    <div className="actions"><a className="button" href="/api/me/export" download>Download my data</a><button className="danger" onClick={() => setEnding(true)}>Delete my account</button></div>
    {leaving && <Leave group={leaving} onClose={() => setLeaving(null)} />}
    {ending && <End onClose={() => setEnding(false)} onDone={onSignedOut} />}
  </div>
}

function Leave({ group, onClose }: { group: Group; onClose: () => void }) {
  const leave = useAction(async () => { const you = (await api.members(group.id)).find((m) => m.you); if (you) await api.removeFriend(group.id, you.id); location.reload() })
  return <Dialog title={`Leave ${group.name}?`} onClose={onClose}>{(close) => <>
    {leave.problem && <Problem>{leave.problem}</Problem>}
    <p>You need a new invite to come back. {group.role === 'owner' && 'If you are the only owner, somebody else becomes the owner. If nobody else has signed in, the group and its reviews are deleted.'}</p>
    <div className="actions"><button className="danger" disabled={leave.busy} onClick={() => leave.run()}>Leave</button><button autoFocus onClick={close}>Cancel</button></div></>}</Dialog>
}

function End({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [sure, setSure] = useState(false), end = useAction(async () => { await api.deleteMe(); onDone() })
  return <Dialog title="Delete your account?" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void end.run() }}>
    {end.problem && <Problem>{end.problem}</Problem>}
    <p>This can't be undone. Your sign-in, Riot accounts, Solo Queue games and share links are deleted. Notes, plans and saved drafts stay in the group without your name. Your group's Flex games stay too. A group nobody else has signed in to is deleted.</p>
    <label className="tick"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Yes, delete my account</label>
    <div className="actions"><button className="danger" disabled={!sure || end.busy}>Delete</button><button type="button" onClick={close}>Cancel</button></div></form>}</Dialog>
}
