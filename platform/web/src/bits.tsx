import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Stat } from './api.ts'
import { chooseTheme, currentTheme } from './theme.ts'

// Art from Riot's Data Dragon, kept here so no visitor's browser has to ask Riot for it.
export const ART = { vi: new URL('./art/vi.webp', import.meta.url).href, map: new URL('./art/map.webp', import.meta.url).href }

/** The big picture at the top of a page. It fades into the page behind the words. */
export const Hero = ({ children }: { children: ReactNode }) =>
  <div className="hero"><img src={ART.vi} alt="" width={1280} height={720} /><div className="hero-in">{children}</div></div>

/** Champion art from Riot: wide for the top of a page, tall for a person. */
export const splashOf = (champion: string) => `https://ddragon.leagueoflegends.com/cdn/img/champion/centered/${champion}_0.jpg`
export const tall = (champion: string) => `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${champion}_0.jpg`

/** The top of a page, over the art of a champion somebody played. */
export const Banner = ({ art, children }: { art?: string; children: ReactNode }) =>
  <header className={`banner${art ? '' : ' bare'}`}>{art && <img src={art} alt="" width={1280} height={720} />}<div className="banner-in">{children}</div></header>

export function ThemeButton() {
  const [theme, setTheme] = useState(currentTheme)
  const other = theme === 'dark' ? 'light' : 'dark'
  return <button className="quiet icon" aria-label={`Use ${other} mode`} title={`Use ${other} mode`} onClick={() => { chooseTheme(other); setTheme(other) }}>
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {other === 'light' ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.400 1.400m11.200 11.200L19 19M5 19l1.400-1.400M17.600 6.400 19 5" /></> : <path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500Z" />}
    </svg>
  </button>
}

export const Problem = ({ children }: { children: ReactNode }) => <p className="problem" role="alert">{children}</p>

/** Runs one request at a time and keeps what went wrong, ready to show. */
export function useAction<A extends unknown[]>(work: (...args: A) => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const run = async (...args: A) => {
    if (busy) return
    setBusy(true); setProblem(null)
    try { await work(...args) } catch (e) { setProblem((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, problem, run }
}

/** A form over the page: a sheet at the bottom on phones, a box in the middle on larger screens. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current?.showModal() }, [])
  return <dialog ref={box} aria-labelledby="dialog-title" onClose={onClose}><h2 id="dialog-title">{title}</h2>{children(() => box.current?.close())}</dialog>
}

/** Buttons instead of a long scroll. */
export const Pager = ({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) => pages > 1 &&
  <div className="pager"><button disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button><span role="status">Page {page + 1} of {pages}</span><button disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</button></div>

/** A champion's portrait from the patch the game was played on. Your team is round, opponents are square. */
export const Face = ({ patch, champion, name, theirs, now }: { patch: string; champion: string; name: string; theirs?: boolean; now?: boolean }) =>
  // Riot spells Fiddlesticks two ways.
  <img className={`face${theirs ? ' them' : ''}`} src={`https://ddragon.leagueoflegends.com/cdn/${patch}.1/img/champion/${champion === 'FiddleSticks' ? 'Fiddlesticks' : champion}.png`} alt={name} width={40} height={40} loading={now ? 'eager' : 'lazy'} crossOrigin="anonymous" />

/** The top of a page that loads something first. */
export const Loading = ({ title, load, onBack }: { title: string; load: { problem: string | null; run: () => void }; onBack: () => void }) =>
  <div className="report"><button className="quiet back" onClick={onBack}>All games</button><h1>{title}</h1>{load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading…</p>}</div>

/** Buttons for the parts of a page: at the bottom of a phone, one part each. Larger screens have them under the title and
 *  fit a few parts side by side, so `wide` names the first of each set. style.css has the same sets. */
export function Views<V extends string>({ label, view, views, wide, onView }: { label: string; view: V; views: [V, string][]; wide?: Partial<Record<V, string>>; onView: (v: V) => void }) {
  const first = views.find(([v]) => !wide || wide[v])?.[0]
  let set = first
  const sets = new Map(views.map(([v]) => [v, (set = !wide || wide[v] ? v : set)] as const)), now = phone() ? view : sets.get(view)
  return <nav className="views" aria-label={label}>{views.map(([v, name]) => <button key={v} className={sets.get(v) === v ? undefined : 'only-phone'} aria-current={now === v ? 'page' : undefined} onClick={() => { onView(v); if (phone()) window.scrollTo?.(0, 0) }}>
    {phone() ? name : wide?.[v] ?? name}</button>)}</nav>
}

/** Phones show less at a time and page through the rest. */
export const phone = () => window.innerWidth < 896

/** How many rows of this height fit under a page's heading without scrolling. */
export const fits = (row: number, above: number, most = 5) => (phone() ? Math.max(2, Math.min(most, Math.floor((window.innerHeight - above) / row))) : 8)

/** A few buttons of which one is on. */
export const Choice = ({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) =>
  <div className="choice" role="group" aria-label={label}>{options.map(([k, name]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{name}</button>)}</div>

/** Leaguepedia's licence asks for its name and a link wherever its numbers show. */
export const ProCredit = () => <p className="soft">Pro games of the last year: <a href="https://lol.fandom.com" rel="noreferrer" target="_blank">Leaguepedia</a>, <a href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noreferrer" target="_blank">CC BY-SA 3.0</a>.</p>

/** Each number on a line with the average pro in the middle, as in flex-review and pre-game-guide. */
export const ProLines = ({ stats }: { stats: Stat[] }) => <><ul className="pro-lines">{stats.map((s) => <li key={s.label}>
  <span>{s.label}</span><b className={s.shade < 0 ? 'short' : ''}>{s.you}</b>
  <span className="line" aria-hidden="true">{s.usual_at != null && <u style={{ left: `${s.usual_at}%` }} />}<i className={s.shade < 0 ? 'bad' : ''} style={{ left: `${s.at}%` }} /></span>
  <span className="soft">pro {s.pro}</span>{s.usual && <span className="hidden">, usually {s.usual}</span>}<span className="hidden">, {FAR[String(s.far ?? 0)]}</span></li>)}</ul>
  <p className="soft">Middle line: the average pro in this role. Coral: well short of it.{stats.some((s) => s.usual_at != null) && ' Empty square: their usual.'}</p></>
const FAR: Record<string, string> = { '-2': 'far below the average pro', '-1': 'below the average pro', 0: 'about equal to the average pro', 1: 'above the average pro', 2: 'far above the average pro' }
