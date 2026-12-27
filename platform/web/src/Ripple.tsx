import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type Group, type LiveTeams, type Said, type Source } from './api.ts'
import { Pager, Problem, useAction } from './bits.tsx'

// The River Sprite of Teamfight Tactics, from Riot's Data Dragon, kept here like the other art.
const RIPPLE = new URL('./art/ripple.webp', import.meta.url).href
const HELLO = "I'm Ripple. Ask me about runes, lanes, counters or who goes well together."
const POKES = ['Hey, that tickles!', 'Splash. Your turn.', 'I live in the river. Ward it, please.', 'Boop received. Got a question?', 'I float for a living. What do you need?']

export const RippleFace = ({ mood = '' }: { mood?: string }) => <img className={`ripple ${mood}`} src={RIPPLE} alt="" width={273} height={244} />

/** The model writes bold words and short lists. Nothing else is turned into markup. */
export function Prose({ text }: { text: string }) {
  const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x.replace(/\*\*|^#+\s*/g, '')))
  const parts: ReactNode[] = []
  let list: string[] = []
  const flush = () => { if (list.length) parts.push(<ul key={parts.length}>{list.map((x, i) => <li key={i}>{bold(x)}</li>)}</ul>); list = [] }
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line)
    if (item) list.push(item[1]!)
    else { flush(); parts.push(<p key={parts.length}>{bold(line)}</p>) }
  }
  flush()
  return <>{parts}</>
}

/** Talks about whatever is on the page now. The talk stays when a pick changes. */
export function Chat({ group, teams, starters }: { group: Group; teams: LiveTeams; starters: string[] }) {
  const [talk, setTalk] = useState<Said[]>([]), [text, setText] = useState(''), [page, setPage] = useState(0), [now, setNow] = useState(''), [poke, setPoke] = useState(-1), [sources, setSources] = useState<Source[][]>([])
  const ask = useAction(async (question: string) => {
    setNow(question); setText('')
    try {
      const { answer, sources: read = [] } = await api.askLive(group.id, teams, question, talk.slice(-4).map((m) => ({ ...m, content: m.content.slice(0, 2000) })))
      setTalk([...talk, { role: 'user', content: question }, { role: 'assistant', content: answer }]); setSources([...sources, read]); setPage(talk.length / 2); setPoke(-1)
    } catch (e) { setText(question); throw e }
  })
  // The model needs a while to read five champions, so it starts before anybody asks.
  const foes = teams.theirs.join()
  useEffect(() => { if (teams.theirs.length === 5) api.readyLive(group.id, teams).catch(() => {}) }, [foes, teams.me])
  const said = talk[page * 2], mood = ask.busy ? 'thinks' : ask.problem ? 'sad' : poke >= 0 ? `hops${poke % 2}` : said ? 'talks' : ''
  return <div className={`chat${talk.length ? ' going' : ''}`}>
    <div className="speech"><button type="button" className="poke" aria-label="Poke Ripple" onClick={() => setPoke((poke + 1) % POKES.length)}><RippleFace mood={mood} /></button>
      <div className="bubble" role="status" tabIndex={0} aria-label="Ripple">{ask.busy ? <><p className="soft">{now}</p><p>Let me dive for that…<br /><small className="soft">The first answer can take a minute.</small></p></>
        : poke >= 0 ? <p>{POKES[poke]}</p> : said ? <><p className="soft">{said.content}</p><Prose text={talk[page * 2 + 1]!.content} />{!!sources[page]?.length && <><p className="soft small">Also read:</p><ul className="small">{sources[page].map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.title}</a></li>)}</ul></>}</> : <p>{HELLO}</p>}</div></div>
    {ask.problem && <Problem>{ask.problem}</Problem>}
    <Pager page={page} pages={talk.length / 2} onPage={(p) => { setPage(p); setPoke(-1) }} />
    {!ask.busy && <ul className="starters" aria-label="Questions to start with">{starters.map((q) => <li key={q}><button onClick={() => ask.run(q)}>{q}</button></li>)}</ul>}
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void ask.run(text.trim()) }}><label htmlFor="question" className="hidden">Your question</label>
      <input id="question" required maxLength={400} autoComplete="off" placeholder="Ask about any champion" value={text} onChange={(e) => setText(e.target.value)} /><button className="main" disabled={ask.busy}>Ask</button></form>
    <p className="soft small">Written by AI, so check anything important. Questions aren't saved, and it can't see your match.</p>
  </div>
}

/** A button with Ripple on it, and the talk beside the page. On a phone it covers the page instead. */
export function Corner({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), [used, setUsed] = useState(false), [open, setOpen] = useState(false)
  const show = () => { setUsed(true); setOpen(true); if (window.innerWidth < 896) box.current?.showModal(); else box.current?.show() }
  return <><button className="call" aria-expanded={open} onClick={() => (open ? box.current?.close() : show())}><RippleFace /><span>Ask Ripple</span></button>
    <dialog ref={box} className="beside" aria-label="Ripple" onClose={() => setOpen(false)} onKeyDown={(e) => { if (e.key === 'Escape') box.current?.close() }}>
      <button className="quiet shut" onClick={() => box.current?.close()}>Close</button>{used && children}</dialog></>
}
