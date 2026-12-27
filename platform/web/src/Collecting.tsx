import { useEffect, useState } from 'react'
import { api, type Collecting } from './api.ts'
import { Dialog } from './bits.tsx'

const REGIONS: Record<string, string> = { SG2: 'SEA', KR: 'Korea', EUW1: 'West Europe', NA1: 'North America' }
const EVERY = 20_000
const STATES: Record<Collecting['state'], [short: string, long: string]> = {
  reading: ['Collecting games now', 'Games are coming in from Riot right now.'],
  waiting: ['No new games right now', 'Nothing came in for ten minutes. It starts again by itself, for example after an import.'],
  full: ['Collection is full', 'Every region has the games it needs. New ones replace the oldest.'],
  off: ['Collecting is switched off', 'DRAFT_GAMES is 0 on the server.'],
  stopped: ['Collecting has stopped', "The background worker isn't running on the server."],
  no_key: ['Collecting has stopped', 'The server has no Riot API key.'],
  refused: ['Collecting has stopped', 'Riot refused the API key. Development keys end after 24 hours, so it probably needs a new one.'],
  down: ['Riot is not answering', "Riot's servers aren't answering. It tries again every few minutes."],
}
const HEALTHY = ['reading', 'full', 'waiting']

export function ago(when: string | null, now = Date.now()): string {
  if (!when) return 'not yet'
  const s = Math.max(0, Math.round((now - Date.parse(when)) / 1000))
  return s < 60 ? `${s} seconds ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`
}

/** Whether ranked games are arriving, asked again every 20 seconds while the page is in view. */
export function CollectingLine() {
  const [data, setData] = useState<Collecting | null>(null), [open, setOpen] = useState(false)
  useEffect(() => {
    let gone = false
    const look = () => { if (!document.hidden) api.collecting().then((d) => { if (!gone) setData(d) }, () => {}) }
    look()
    const timer = setInterval(look, EVERY)
    document.addEventListener('visibilitychange', look)
    return () => { gone = true; clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [])
  if (!data) return null
  const [short, long] = STATES[data.state]
  return <><button className="collecting" onClick={() => setOpen(true)}><i className={data.state === 'reading' ? 'on' : HEALTHY.includes(data.state) ? '' : 'bad'} aria-hidden="true" />{short}{data.state === 'reading' && <span className="soft">{data.last_hour.toLocaleString()} in the last hour</span>}</button>
    {open && <Dialog title="Ranked games" onClose={() => setOpen(false)}>{(close) => <>
      <p>{long}</p>
      <p><b>{data.games.toLocaleString()}</b> of {data.wanted.toLocaleString()} games. Newest one read {ago(data.last_read)}.</p>
      <table className="compare"><thead><tr><th scope="col">Region</th><th scope="col">Games</th><th scope="col">Last hour</th><th scope="col">Newest</th></tr></thead>
        <tbody>{data.regions.map((r) => <tr key={r.region}><th scope="row">{REGIONS[r.region] ?? r.region}</th><td>{r.games.toLocaleString()}</td><td>{r.last_hour ? `+${r.last_hour.toLocaleString()}` : '0'}</td><td>{ago(r.last_read)}</td></tr>)}</tbody></table>
      <p className="soft">{data.china ? `Chinese super server: numbers from ${new Date(`${data.china}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}. Tencent updates them once a day.` : 'No numbers from the Chinese super server yet.'}</p>
      <div className="actions"><button onClick={close}>Close</button></div></>}</Dialog>}</>
}
