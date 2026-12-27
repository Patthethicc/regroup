import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Rate, Review, Trends } from './api.ts'
import { Face } from './bits.tsx'
import { Bars } from './Trends.tsx'
import { change, Chart, clock, Stats } from './Review.tsx'

/** Opens the browser's print window, which saves a PDF on every device. The page for it exists only
 *  while printing, because it repeats what is on the screen. */
export function usePaper(): [boolean, () => Promise<void>] {
  const [on, setOn] = useState(false)
  useEffect(() => { const done = () => setOn(false); addEventListener('afterprint', done); return () => removeEventListener('afterprint', done) }, [])
  return [on, async () => {
    flushSync(() => setOn(true))
    await Promise.all([...document.querySelectorAll<HTMLImageElement>('.paper img')].map((i) => i.decode().catch(() => {})))
    window.print()
  }]
}

const date = (when: string | number) => new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
const LEGAL = 'Regroup isn\'t endorsed by Riot Games and doesn\'t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties.'

export const ReviewPaper = ({ data, group }: { data: Review; group: string }) => <article className="paper">
  <h1>{data.headline}</h1>
  <p>{group}, {date(data.played_at)}, {clock(data.seconds)}, patch {data.patch}</p>
  <div className="lineups"><ul>{data.players.map((p) => <li key={p.position}><Face now patch={data.patch} champion={p.champion} name={p.champion_name} /></li>)}</ul>
    <ul>{data.opponents.map((p) => <li key={p.position}><Face now patch={data.patch} champion={p.champion} name={p.champion_name} theirs /></li>)}</ul></div>
  <h2>Win chance</h2><Chart data={data} />
  <ol>{data.swings.map((s, i) => <li key={i}><b>{clock(s.at)} {s.title}, {change(s)}.</b> {s.story} {s.pro}</li>)}</ol>
  <table className="compare"><thead><tr><th /><th>You</th><th>Them</th></tr></thead><tbody>{[...data.score, ...data.habits].map((r) => <tr key={r.label}><th>{r.label}</th><td>{r.us}</td><td>{r.them}</td></tr>)}</tbody></table>
  {data.players.filter((p) => p.member).map((p) => <section key={p.position}><h2>{p.member}, {p.champion_name}, {p.kills} / {p.deaths} / {p.assists}</h2>
    <div className="beside"><Stats player={p} /><div>{p.work.map((w) => <p key={w.title}><b>{w.title}.</b> {w.text} {w.tip}</p>)}{p.good.length > 0 && <p>Went well: {p.good.join('; ')}.</p>}</div></div></section>)}
  <p className="soft">{LEGAL}</p>
</article>

export const TrendsPaper = ({ data, group }: { data: Trends; group: string }) => <article className="paper">
  <h1>{group}</h1><p>{data.wins} wins and {data.games - data.wins} losses in {data.games} Ranked Flex games, {date(Date.now())}</p>
  <section><h2>Habits, most costly first</h2><ul className="rows">{data.habits!.map((h) => <li key={h.name}><div><b>{h.name}</b>, {h.detail}</div><span>{h.verdict}</span></li>)}</ul></section>
  <div className="beside"><section><h2>Wins by gold at 15 minutes</h2><Bars rows={data.gold as Rate[]} what="won" /></section>
    <section><h2>Dragons by who died just before</h2><Bars rows={data.dragons as Rate[]} what="taken" /></section></div>
  <section><h2>How you lose</h2><ul className="rows">{data.losses!.map((k) => <li key={k.title}><div><b>{k.title}</b>, {k.text}</div><span>{k.count} games</span></li>)}</ul></section>
  {data.players!.filter((p) => p.stats.length).map((p) => <section key={p.member}><h2>{p.member}, {p.position}, {p.games} games</h2>
    <div className="beside"><Stats player={p} /><div>{p.work.map((w) => <p key={w.text}>{w.text} {w.tip}</p>)}<p>Most played: {p.champions.slice(0, 3).map((c) => `${c.champion_name} (${c.wins} of ${c.games} won)`).join(', ')}.</p></div></div></section>)}
  <p className="soft">{LEGAL}</p>
</article>
