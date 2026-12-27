// Runes and items for one champion in one role, from what people take in ranked and pro games.
import { useEffect, useState, type ReactNode } from 'react'
import { api, type ChampionPage, type Drawn, type GameHelp, type Group, type SeatBuild } from './api.ts'
import { listed } from './advice.tsx'
import { Choice, Face, phone, ProCredit, useAction } from './bits.tsx'
import { ROLES, SEAT_NAMES, type Seat } from './board.ts'

export interface Foe { champion: string; role: Seat; sure: boolean }
export const buildOf = (help: GameHelp | null, champion: string, seat: Seat): SeatBuild | undefined => help?.builds[`${champion}|${ROLES.indexOf(seat)}`]
const share = (n: number, of: number) => `${Math.round((100 * n) / of)}%`

export function useHelp(group: Group) {
  const [help, setHelp] = useState<GameHelp | null>(null), load = useAction(async () => setHelp(await api.help(group.id)))
  useEffect(() => { void load.run() }, [])
  return { help, problem: load.problem, again: load.run }
}

/** Whose runes and items to show. */
export const Who = ({ seats, at, champions, patch, name, onSeat }: { seats: Seat[]; at: Seat; champions: Partial<Record<Seat, string>>; patch: string; name: (c: string) => string; onSeat: (s: Seat) => void }) =>
  <div className="whose" role="group" aria-label="Champion">{seats.map((s) => <button key={s} aria-pressed={s === at} onClick={() => onSeat(s)}><Face patch={patch} champion={champions[s]!} name={`${name(champions[s]!)}, ${SEAT_NAMES[s].toLowerCase()}`} now /></button>)}</div>

const Rune = ({ of, on }: { of: Drawn; on: boolean }) => <li className={on ? 'on' : ''} title={of.name}>{of.picture && <img src={of.picture} alt={on ? of.name : ''} width={32} height={32} loading="lazy" />}</li>

/** The usual pages as the game draws them, with the chosen runes lit. */
export function Runes({ help, champion, seat, foes, name }: { help: GameHelp; champion: string; seat: Seat; foes: Foe[]; name: (c: string) => string }) {
  const [page, setPage] = useState(0), b = buildOf(help, champion, seat), foe = foes.find((e) => e.role === seat), swap = foe && b?.into?.[foe.champion]
  if (!b) return <p>Too few ranked games with {name(champion)} {SEAT_NAMES[seat].toLowerCase()}.</p>
  const pages = (b.paged ?? 0) >= 20 ? b.pages! : [], at = pages[page] ?? pages[0], took = new Set(at?.[0].slice(0, 6)), trees = help.trees ?? []
  const treeOf = (rune?: string) => trees.find((t) => t.rows.some((row) => row.some((r) => r.name === rune))), main = treeOf(at?.[0][0]), second = treeOf(at?.[0][4])
  const icon = (rune: string) => trees.flatMap((t) => t.rows.flat()).find((r) => r.name === rune)?.picture
  return <div className="runes">
    {swap && foe && <p className="note">Into {name(foe.champion)}, {swap[1]}% take <b>{swap[0]}</b>. It's usually {swap[2]}%.</p>}
    {at ? <><div className="rune-pages" role="group" aria-label="Rune page">{pages.map(([p, n], i) => <button key={i} aria-pressed={p === at[0]} onClick={() => setPage(i)}>{icon(p[0]!) && <img src={icon(p[0]!)!} alt="" width={36} height={36} />}<span><b>{p[0]}</b><small>{share(n, b.paged!)} of pages</small></span></button>)}</div>
      {main && second ? <div className="trees">{[main, second].map((t, i) => <div key={t.name}><h3>{t.name}</h3>{t.rows.slice(i).map((row, k) => { const on = row.find((r) => took.has(r.name)); return (
          <div className={"tree-row"} key={k}><ul>{row.map((r) => <Rune key={r.name} of={r} on={r === on} />)}</ul><small aria-hidden="true">{on?.name}</small></div>) })}</div>)}</div>
        : <><p>{at[0].slice(1, 4).join(', ')}</p><p>With {at[0].slice(4, 6).join(' and ')}</p></>}
      <p className="soft shards">{at[0].slice(6).join(', ')}</p></>
      : <ul className="rows">{b.runes.map(([r, n]) => <li key={r}><b>{r}</b><span>{share(n, b.games)}</span></li>)}</ul>}
    {foe && !swap && !phone() && <p className="soft">People don't change runes much into {name(foe.champion)}{foe.sure ? '' : ', if that is the lane'}, or there are too few games to tell.</p>}
    <Source><p className="soft">From {b.games.toLocaleString()} ranked games. What people take, not proof that it wins more.</p></Source></div>
}

/** Where the numbers come from. Phones keep it behind a button so the page fits the screen. */
const Source = ({ children }: { children: ReactNode }) => phone() ? <details className="source"><summary>About these numbers</summary>{children}</details> : <>{children}</>

const planKey = (champion: string, seat: Seat) => `build:${champion}|${seat}`
export function planOf(champion: string, seat: Seat): string[] { try { const x: unknown = JSON.parse(localStorage.getItem(planKey(champion, seat))!); return Array.isArray(x) ? x.filter((i) => typeof i === 'string').slice(0, 6) : [] } catch { return [] } }

/** Finished items in groups. Press them in the order you want to buy them and they become your plan. */
export function Items({ group, help, champion, seat, foes, name }: { group: Group; help: GameHelp; champion: string; seat: Seat; foes: Foe[]; name: (c: string) => string }) {
  const [plan, setPlan] = useState(() => planOf(champion, seat)), [page, setPage] = useState<ChampionPage | null>(null), [copied, setCopied] = useState(''), [shown, setShown] = useState('usual')
  useEffect(() => { let on = true; api.champion(group.id, champion).then((p) => on && setPage(p), () => {}); return () => { on = false } }, [])
  const b = buildOf(help, champion, seat), pro = page?.pros.find((p) => p.seat === ROLES.indexOf(seat))
  // What part of their damage is magic, from how much each enemy usually deals.
  const magic = foes.flatMap((e) => buildOf(help, e.champion, e.role)?.magic ?? []), mean = magic.reduce((a, x) => a + x, 0) / (magic.length || 1)
  const kind = magic.length < 3 ? null : mean >= 50 ? 'magic' : mean <= 30 ? 'physical' : null, extra = kind ? b?.versus?.[kind] ?? [] : []
  const change = (next: string[]) => { setPlan(next); setCopied(''); try { localStorage.setItem(planKey(champion, seat), JSON.stringify(next)) } catch { /* private browsing */ } }
  const copy = async () => { const runes = b?.pages?.[0]?.[0]; try { await navigator.clipboard.writeText([`${name(champion)} ${SEAT_NAMES[seat].toLowerCase()}`, runes && `Runes: ${runes.join(', ')}`, `Items: ${(plan.length ? plan : b!.items.map(([i]) => i)).join(', ')}`].filter(Boolean).join('\n')); setCopied('Copied.') } catch { setCopied("Couldn't copy it.") } }
  if (!b) return <p>Too few ranked games with {name(champion)} {SEAT_NAMES[seat].toLowerCase()}.</p>
  const column = (title: string, rows: [string, string][], none?: string) => (rows.length > 0 || none) && <div className="buy"><h3>{title}</h3>{!rows.length ? <p className="soft">{none}</p> : <ul>{rows.map(([item, why]) => { const i = plan.indexOf(item), about = help.items?.[item]
    return <li key={item}><button aria-pressed={i >= 0} onClick={() => change(i >= 0 ? plan.filter((x) => x !== item) : [...plan, item].slice(-6))}>{about && <img src={about.picture} alt="" width={40} height={40} loading="lazy" />}<span><b>{item}</b><small>{why}</small>{about && <small className="gold">{about.gold.toLocaleString()} gold</small>}</span>{i >= 0 && <i className="num"><span className="hidden">number </span>{i + 1}</i>}</button></li> })}</ul>}</div>
  const on = (k: string) => !phone() || shown === k
  const usual = b.items.map(([i, n]): [string, string] => [i, `in ${share(n, b.games)} of games`]), gold = plan.reduce((x, i) => x + (help.items?.[i]?.gold ?? 0), 0)
  return <>
    <div className="plan-top"><p role="status">{plan.length ? <><b>Your plan:</b> {plan.join(', then ')}{gold > 0 && <span className="soft">, {gold.toLocaleString()} gold</span>}</> : 'Press items in the order you want to buy them.'} {copied}</p>
      <div className="actions">{plan.length > 0 && <button onClick={() => change([])}>Clear</button>}<button onClick={copy}>Copy plan</button></div></div>
    {phone() && <Choice label="Which items" value={shown} onChange={setShown} options={[['usual', 'Most'], ['often', 'Often'], ['damage', 'Into them'], ...(pro ? [['pros', 'Pros'] as [string, string]] : [])]} />}
    <div className="buys">{on('usual') && column('Most bought', usual.slice(0, 2))}{on('often') && column('Often too', usual.slice(2, 6))}
      {on('damage') && column(kind ? `Into ${kind} damage` : 'Into their damage', extra.map(([i, there, was]): [string, string] => [i, `${there}%${phone() ? '' : ' here'}, usually ${was}%`]), kind ? "People don't change much for that here." : magic.length < 3 ? 'Add three enemies to see what changes against their damage.' : 'Their damage is mixed, so the usual items fit.')}
      {on('pros') && pro && column('Pros finish', pro.items.slice(0, 4).map(([i, n]): [string, string] => [i, `${n} of ${pro.games} games`]))}</div>
    {kind && !phone() && <p className="soft">Their damage is mostly {kind}{extra.length ? <>, so people finish more {listed(extra.map(([i, there, was]) => `${i} (${there}%, usually ${was}%)`))}</> : ''}.</p>}
    <Source><p className="soft">What people have at the end of {b.games.toLocaleString()} ranked games, not proof that it wins more. Riot's results don't say in which order they were bought.</p>{pro && <ProCredit />}</Source></>
}
