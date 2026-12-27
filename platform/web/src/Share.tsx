import { useEffect, useState } from 'react'
import { api, type Group, type Review, type Share } from './api.ts'
import { Dialog, Pager, Problem, useAction } from './bits.tsx'
import { Loaded } from './Review.tsx'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

/** What somebody with a link sees. No sign-in, no notes. */
export function Shared({ token }: { token: string }) {
  const [data, setData] = useState<Review | null>(null)
  const load = useAction(async () => setData(await api.shared(token)))
  useEffect(() => { void load.run() }, [])
  if (data) return <div className="report shared"><Loaded data={data} /></div>
  return <div className="report"><h1>Shared review</h1>{load.problem ? <Problem>{load.problem}</Problem> : <p role="status">Loading the review…</p>}</div>
}

/** Makes a link to this review, and lists the group's links to it. */
export function ShareForm({ group, game, onClose }: { group: Group; game: string; onClose: () => void }) {
  const [links, setLinks] = useState<Share[]>([])
  const [names, setNames] = useState(false)
  const [days, setDays] = useState(7)
  const [made, setMade] = useState<Share | null>(null)
  const [copied, setCopied] = useState(false)
  const [page, setPage] = useState(0)
  const refresh = async () => setLinks((await api.shares(group.id)).filter((s) => s.match_id === game))
  const load = useAction(refresh)
  const make = useAction(async () => { setCopied(false); setMade(await api.share(group.id, game, days, names)); await refresh() })
  const stop = useAction(async (s: Share) => { await api.stopSharing(group.id, s.id); if (made?.id === s.id) setMade(null); await refresh() })
  const copy = useAction(async () => {
    try { await navigator.clipboard.writeText(made!.url!) } catch { throw new Error("Couldn't copy. Select the link and copy it yourself.") }
    setCopied(true)
  })
  useEffect(() => { void load.run() }, [])
  const problem = make.problem ?? stop.problem ?? copy.problem ?? load.problem, pages = Math.ceil(links.length / 3), at = Math.min(page, Math.max(0, pages - 1))
  return <Dialog title="Share this review" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void make.run() }}>
    {problem && <Problem>{problem}</Problem>}
    <p>Anyone with the link can read it without signing in. Coaches' notes stay private.</p>
    <label htmlFor="share-days">The link works for</label>
    <select id="share-days" value={days} onChange={(e) => setDays(+e.target.value)}><option value={1}>1 day</option><option value={7}>7 days</option><option value={30}>30 days</option></select>
    <label className="tick"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />Show your names, not just the roles</label>
    {made?.url && <><label htmlFor="share-link">Link</label><input id="share-link" readOnly value={made.url} onFocus={(e) => e.target.select()} />
      <p className="soft" role="status">{copied ? 'Copied.' : 'Copy it now. It is only shown once.'}</p></>}
    {links.length > 0 && <><b>Links to this game</b><ul className="rows">{links.slice(at * 3, at * 3 + 3).map((s) => <li key={s.id}><span>Until {day(s.expires_at)}<br /><span className="tag">{s.author ?? 'Someone who left'}, {s.names ? 'with names' : 'no names'}</span></span>
      {s.can_delete && <button type="button" disabled={stop.busy} onClick={() => stop.run(s)}>Switch off<span className="hidden"> the link until {day(s.expires_at)}</span></button>}</li>)}</ul><Pager page={at} pages={pages} onPage={setPage} /></>}
    <div className="actions">{made?.url ? <button type="button" className="main" onClick={() => copy.run()}>Copy link</button> : <button className="main" disabled={make.busy}>Create link</button>}<button type="button" onClick={close}>Close</button></div>
  </form>}</Dialog>
}
