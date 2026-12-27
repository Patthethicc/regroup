import { useEffect, useState } from 'react'
import { api, type Group, type Recaps } from './api.ts'
import { Dialog, Problem, useAction } from './bits.tsx'

/** Owners can have each session's recap posted to a Discord channel. */
export function RecapSettings({ group }: { group: Group }) {
  const [now, setNow] = useState<Recaps | null>(null)
  const [url, setUrl] = useState('')
  const [open, setOpen] = useState(false)
  const load = useAction(async () => setNow(await api.recaps(group.id)))
  const save = useAction(async () => { setNow(await api.startRecaps(group.id, url)); setUrl(''); setOpen(false) })
  const stop = useAction(async () => { await api.stopRecaps(group.id); setNow({ on: false, channel: null, problem: null }) })
  useEffect(() => { void load.run() }, [])
  const problem = load.problem ?? stop.problem
  return <>
    <h2>Discord recaps</h2>
    {problem && <Problem>{problem}</Problem>}
    {now?.problem && <p className="problem">Discord refused the last recap, so they stopped. The webhook was probably deleted.</p>}
    <p>{now?.on && !now.problem ? `On, through the webhook "${now.channel}". A recap is posted three hours after you stop playing.` : 'Post what happened to a channel three hours after you stop playing.'}</p>
    <div className="actions"><button onClick={() => setOpen(true)}>{now?.on ? 'Change webhook' : 'Set up'}</button>{now?.on && <button disabled={stop.busy} onClick={() => stop.run()}>Turn off</button>}</div>
    {open && <Dialog title="Discord recaps" onClose={() => setOpen(false)}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      {save.problem && <Problem>{save.problem}</Problem>}
      <p>In Discord, open the channel's settings, then Integrations, Webhooks, New webhook, Copy webhook URL.</p>
      <label htmlFor="webhook">Webhook URL</label>
      <input id="webhook" type="password" required maxLength={250} autoComplete="off" autoFocus aria-describedby="webhook-help" value={url} onChange={(e) => setUrl(e.target.value)} />
      <p id="webhook-help" className="soft">Treat it like a password. Everyone in that channel will see results and names.</p>
      <div className="actions"><button className="main" disabled={save.busy}>Save</button><button type="button" onClick={close}>Cancel</button></div>
    </form>}</Dialog>}
  </>
}
