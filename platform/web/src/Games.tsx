import { useEffect, useState } from 'react'
import { api, type Game, type Games as GamesData, type Group } from './api.ts'
import { Face, Pager, phone, Problem, useAction } from './bits.tsx'

const POLL = 5000
/** As many games as fit a phone without scrolling: two on a small one, four at most. */
const PAGE = phone() ? Math.max(2, Math.min(4, Math.floor((window.innerHeight - 500) / 112))) : 8

const PROBLEMS: Record<string, string> = {
  'no key': 'New games can\'t be found: the server has no Riot key.',
  refused: 'New games can\'t be found: Riot refused the key. It may have expired. The owner needs to put a new one on the server.',
  down: 'Riot isn\'t answering. New games will appear once it does.',
}
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Ranked Flex games the group played together, newest first. */
export function Games({ group, onOpen, onNewest }: { group: Group; onOpen: (page: string) => void; onNewest: (game: Game | undefined) => void }) {
  const [data, setData] = useState<GamesData | null>(null)
  const [page, setPage] = useState(0)
  const load = useAction(async () => setData(await api.games(group.id)))
  const check = useAction(async () => { await api.checkGames(group.id); setData(await api.games(group.id)) })
  const working = !!data && (data.checking || data.waiting > 0)
  useEffect(() => { void load.run() }, [])
  useEffect(() => { if (data) onNewest(data.games[0]) }, [data?.games[0]?.id])
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => { api.games(group.id).then(setData, () => {}) }, POLL)
    return () => clearInterval(timer)
  }, [working, group.id])

  if (!data) return load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading games…</p>
  const enough = data.confirmed >= data.needed
  return <>
    <div className="pick"><h2 id="games">Flex games</h2>
      {group.role !== 'viewer' && enough && <button disabled={check.busy || data.checking} onClick={() => check.run()}>Check now</button>}</div>
    {check.problem && <Problem>{check.problem}</Problem>}
    {data.riot_problem && <p className="problem">{PROBLEMS[data.riot_problem] ?? PROBLEMS.down}</p>}
    <p className="soft" role="status">{!enough ? '' : data.checking ? 'Looking for games…' : data.waiting ? `Importing, ${data.waiting} to go. This takes a few seconds for each game.` : data.checked_at ? `Last checked ${time(data.checked_at)}.` : 'Not checked yet.'}</p>
    {data.streak > 1 && <p>{data.streak} wins in a row{data.streak >= data.best_streak ? ', your best so far' : `. Your best is ${data.best_streak}`}.</p>}
    {!enough && <p>Games appear once {data.needed} people here have a Riot ID that Riot has confirmed. So far: {data.confirmed}.</p>}
    {enough && !data.games.length && !working && data.checked_at && <p>No Ranked Flex games found with at least {data.needed} of you on the same side.</p>}
    <ul className="games">{data.games.slice(page * PAGE, (page + 1) * PAGE).map((g) => <li key={g.id} className={`${g.reviewed ? 'opens' : ''}${g.won ? ' win' : ''}`}>
      <p>{g.reviewed ? <button className={`text ${g.won ? 'won' : 'lost'}`} aria-label={`Review: ${g.won ? 'won' : 'lost'}, ${day(g.played_at)}, ${g.kills} to ${g.deaths}`} onClick={() => onOpen(g.id)}>{g.won ? 'Won' : 'Lost'}</button> : <b className={g.won ? 'won' : 'lost'}>{g.won ? 'Won' : 'Lost'}</b>} <span>{g.kills} to {g.deaths}</span> <span className="soft">{g.minutes} min</span><span className="soft when">{day(g.played_at)}</span></p>
      <ol>{g.players.map((p) => <li key={p.position}><Face patch={g.patch} champion={p.champion} name={p.champion} /><span className={p.member ? '' : 'soft'}>{p.member ?? 'Other'}</span></li>)}</ol>
    </li>)}</ul>
    <Pager page={page} pages={Math.ceil(data.games.length / PAGE)} onPage={setPage} />
  </>
}
