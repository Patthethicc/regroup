import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type China, type DraftPage, type Group, type Member, type SavedDraft, type Team } from './api.ts'
import { Choice, Dialog, Face, Pager, phone, Problem, tall, useAction, Views } from './bits.tsx'
import { empty, inSlot, lineup, nextBan, phaseAfter, picksIn, put, ROLES, SEAT_NAMES, seatPlayer, sequence, setEnemySeat, swap, taken, toolsFor, turn, type Board, type Phase, type Seat, type Slot, type Tools } from './board.ts'
import { CollectingLine } from './Collecting.tsx'
import { Chat, Corner } from './Ripple.tsx'
import type { Estimate, PickAdvice, PickList as PickSource, Slow } from './pregame/advice/types.ts'
import { assignEnemyRoles, roleShare } from './pregame/draft/suggest.ts'

const Shot = lazy(() => import('./Shot.tsx'))
const GameSheet = lazy(() => import('./GameSheet.tsx')), Builds = lazy(() => import('./Builds.tsx'))
type View = 'live' | 'board' | 'builds' | 'checks'
const VIEWS: [View, string][] = [['live', 'Draft'], ['board', 'Board'], ['builds', 'Builds'], ['checks', 'Checks']]
const SOLID = 10_000 // ranked games. In simulations the model gained about twice as much from here on as at 3,000
const SHOWN = phone() ? 3 : 8, BANS = phone() ? 4 : 8
const pct = (x: number) => `${x.toFixed(1)}%`
const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}`
const whose = (n: string) => (/s$/i.test(n) ? `${n}'` : `${n}'s`)
const listed = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`)

export default function Draft({ group, members, teams, onBack }: { group: Group; members: Member[]; teams: Team[]; onBack: () => void }) {
  const [page, setPage] = useState<DraftPage | null>(null)
  const refresh = async () => setPage(await api.drafts(group.id))
  const load = useAction(refresh)
  useEffect(() => { void load.run() }, [])
  if (!page) return <div className="report"><h1>Draft</h1>{load.problem ? <><Problem>{load.problem}</Problem><button onClick={() => load.run()}>Try again</button></> : <p role="status">Loading the draft board…</p>}</div>
  return <Room {...{ group, members, teams, page, refresh, onBack }} />
}

/** The board from last time, if there is one. */
function restore(key: string, start: Board): Board[] {
  try { const b = JSON.parse(localStorage.getItem(key)!) as Board | null; if (b?.theirs.length === 5 && b.bans.ours.length === 5) return [b] } catch { /* unreadable: start empty */ }
  return [start]
}

function Room({ group, members, teams, page, refresh, onBack }: { group: Group; members: Member[]; teams: Team[]; page: DraftPage; refresh: () => Promise<void>; onBack: () => void }) {
  const tools = useMemo(() => toolsFor(page, members), [page.tables, page.players, members])
  const key = `draft:${group.id}`
  const [boards, setBoards] = useState(() => restore(key, { ...empty(), players: lineup(teams, members, page.players) }))
  const [view, setView] = useState<View>('live')
  const [slot, setSlot] = useState<Slot | null>(null)
  const [open, setOpen] = useState<'save' | 'saved' | null>(null)
  const [shot, setShot] = useState(false), [asking, setAsking] = useState(false)
  const board = boards.at(-1)!, [phase, setPhase] = useState<Phase>(() => (picksIn(board) || !nextBan(board) ? 'picks' : 'bans')), set = (b: Board) => {
    setPhase(phaseAfter(board, b, phase))
    if (nextBan(board) && !nextBan(b) && !b.order.length && !b.theirs.some(Boolean)) setAsking(true) // the bans are done, so who picks first?
    setBoards([...boards.slice(-40), b]); try { localStorage.setItem(key, JSON.stringify(b)) } catch { /* private browsing */ } }
  const undo = () => { const left = boards.slice(0, -1); setBoards(left); setPhase(phaseAfter(board, left.at(-1)!, nextBan(left.at(-1)!) && !picksIn(left.at(-1)!) ? 'bans' : phase)); try { localStorage.setItem(key, JSON.stringify(left.at(-1))) } catch { /* as above */ } }
  const now = turn(board, tools), patch = tools.model.data?.meta.patch ?? '16.24', state = useMemo(() => tools.state(board), [board, tools])
  const some = picksIn(board) > 0
  const [chat, setChat] = useState(false)
  useEffect(() => { api.live(group.id).then((s) => setChat(s.chat), () => {}) }, []) // without a model the board works as before
  const made = useMemo(() => [...board.order.map((role) => ({ ours: true, champion: board.ours[role]!, role })), ...board.theirs.flatMap((e) => (e ? [{ ours: false, champion: e.champion, role: e.role }] : []))], [board])
  const steps = useSlow(tools, state, { made }, (a) => (made.length ? a.track(state, made, {}) : []))
  const chance = steps && !steps.at(-1)?.noData ? steps.at(-1)?.after : null
  const shared = { board, tools, patch, state, china: page.china ?? null }
  const small = phone(), turnTo = (to: Phase) => { setPhase(to); if (to === 'picks' && !some) setAsking(true) }
  const odds = <p className="chance" role="status">{!tools.advisor ? <>Reading ranked games: {page.collected.toLocaleString()} of {page.needed.toLocaleString()}. Win chances and advice appear after that.</>
    : !some ? 'The win chance starts with the first pick.'
    : steps?.at(-1)?.noData ? 'No win chance: one of these champions is too rare in its role.'
    : chance ? <><b>{pct(chance.win)}</b> to win, <Range of={chance} />{page.collected < SOLID && <span className="soft">, early</span>}</> : 'Working it out…'}
    {chance && some && !steps?.at(-1)?.noData && <><span className="score" aria-hidden="true"><i style={{ width: `${chance.win}%` }} /><em style={{ left: `${chance.low}%`, right: `${100 - chance.high!}%` }} /></span><b className="lost not-phone" aria-hidden="true">{pct(100 - chance.win)}</b></>}</p>
  const back = small && <button disabled={boards.length < 2} onClick={undo}>Undo</button> // larger screens have it at the top
  const where = <Turn {...{ board, patch, now, phase, name: tools.name }} />

  return <div className="report parts draft" data-view={view}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>Draft</h1>
      <p className="soft">For practice{tools.advisor ? `, from ${page.collected.toLocaleString()} ranked games` : ' between games'}{tools.advisor && page.live && page.live !== patch && `. Patch ${page.live} is out, but these numbers are still from ${patch}`}</p><CollectingLine />{chat && <Corner><DraftChat {...{ group, now, phase }} {...shared} /></Corner>}</header>
    <Views label="Parts of the draft" view={view} views={VIEWS} wide={{ live: 'Live draft', builds: 'Runes and items', checks: 'Your five' }} onView={setView} />
    <section data-part="board" aria-label="Board">
      <Choice label="Your side" value={board.side} options={[['blue', 'Blue, first pick'], ['red', 'Red, second pick']]} onChange={(side) => set({ ...board, side: side as Board['side'] })} />
      {!small && odds}
      {!small && where}
      <div className="sides">
        <ol aria-label="Your team">{ROLES.map((seat) => { const c = board.ours[seat], who = members.find((m) => m.id === board.players[seat])?.name
          return <li key={seat}><button className="seat" onClick={() => setSlot({ team: 'ours', seat })}>{c && !phone() && <img className="art" src={tall(c)} alt="" />}{c ? <Face patch={patch} champion={c} name="" now /> : <i className="blank" />}<span><b>{c ? tools.name(c) : SEAT_NAMES[seat]}</b><small>{c ? `${SEAT_NAMES[seat]}, ` : ''}{who ?? 'nobody yet'}</small></span></button></li> })}</ol>
        <ol aria-label="Their team">{board.theirs.map((e, i) => { const at = e && assignEnemyRoles(state.theirPicks, tools.model).find((x) => x.champion === e.champion)
          return <li key={i}><button className="seat" onClick={() => setSlot({ team: 'theirs', i })}>{e && !phone() && <img className="art" src={tall(e.champion)} alt="" />}{e ? <Face patch={patch} champion={e.champion} name="" theirs now /> : <i className="blank them" />}<span><b>{e ? tools.name(e.champion) : `Enemy ${i + 1}`}</b><small>{at ? `${SEAT_NAMES[at.role]}${at.sure ? '' : '?'}` : 'not picked'}</small></span></button></li> })}</ol>
      </div>
      <div className="bans">{(['ours', 'theirs'] as const).map((k) => <ol key={k} aria-label={k === 'ours' ? 'Your bans' : 'Their bans'}>{board.bans[k].map((c, i) =>
        <li key={i}><button className="ban" aria-label={`${k === 'ours' ? 'Your' : 'Their'} ban ${i + 1}: ${c ? tools.name(c) : 'empty'}`} onClick={() => setSlot({ team: 'ban', ours: k === 'ours', i })}>{c && <Face patch={patch} champion={c} name="" now />}</button></li>)}</ol>)}</div>
      <div className="actions"><button disabled={boards.length < 2} onClick={undo}>Undo</button><button disabled={!some && !board.bans.ours.concat(board.bans.theirs).some(Boolean)} onClick={() => set(empty(board))}>Clear</button>
        <button className="not-phone" onClick={() => setShot(true)}>Screenshot</button>
        {group.role !== 'viewer' && <button disabled={!some} onClick={() => setOpen('save')}>Save</button>}<button disabled={!page.drafts.length} onClick={() => setOpen('saved')}>Saved</button></div>
    </section>
    <section data-part="live" aria-labelledby="live"><h2 id="live" className="hidden">Live draft</h2>
      {small && where}{small && (some || !tools.advisor) && odds}
      <Choice label="Part of the draft" value={phase} options={[['bans', 'Bans'], ['picks', 'Picks']]} onChange={(p) => turnTo(p as Phase)} />
      {phase === 'bans' ? <BanTurn {...shared} back={back} set={set} onSlot={setSlot} onSkip={() => turnTo('picks')} /> : <PickTurn {...shared} {...{ now, set, back }} drafts={page.drafts} onSlot={setSlot} />}
    </section>
    <section data-part="builds" aria-labelledby="builds"><h2 id="builds">Runes and items</h2>{tools.advisor ? <Suspense fallback={<p role="status">Loading…</p>}><Builds {...{ group, board, patch }} enemies={assignEnemyRoles(state.theirPicks, tools.model)} name={tools.name} /></Suspense> : <Waiting />}</section>
    <section data-part="checks" aria-labelledby="checks"><h2 id="checks">Your five</h2><Checks {...shared} steps={steps} sheet={<Suspense fallback={<p role="status">Loading…</p>}><GameSheet {...{ group, members, board, patch }} name={tools.name} /></Suspense>} /></section>
    <Suspense fallback={null}>{shot && <Shot {...{ board, tools, patch }} onClose={() => setShot(false)} onAccept={set} />}</Suspense>
    {asking && !shot && !slot && <Dialog title="Which side are you on?" onClose={() => setAsking(false)}>{(close) => <div className="which-side">{([['blue', 'Blue side', 'You pick first'], ['red', 'Red side', 'They pick first']] as const).map(([side, name, first]) =>
      <button key={side} className={side} onClick={() => { if (side !== board.side) set({ ...board, side }); close() }}><b>{name}</b><small>{first}</small></button>)}</div>}</Dialog>}
    {slot && <SlotForm {...shared} members={members} slot={slot} onClose={() => setSlot(null)} onChange={set} />}
    {open === 'save' && <SaveForm group={group} board={board} tools={tools} onClose={() => setOpen(null)} onSaved={refresh} />}
    {open === 'saved' && <Saved group={group} drafts={page.drafts} onClose={() => setOpen(null)} onOpen={(d) => { set(d.board); setPhase('picks'); setOpen(null) }} onChanged={refresh} />}
  </div>
}

/** Whose turn it is, and the ten picks in order. */
function Turn({ board, patch, now, phase, name }: { board: Board; patch: string; now: ReturnType<typeof turn>; phase: Phase; name: Tools['name'] }) {
  const ban = nextBan(board), at = now ? now.number - 1 : -1
  return <div className="turn"><span role="status">{phase === 'bans' ? ban?.team === 'ban' ? <>{ban.ours ? 'Your ban' : 'Their ban'} <span className="soft">{ban.i + 1} of 5</span></> : 'All bans are in'
    : now ? <>{now.ours ? 'Your turn' : 'Their turn'} <span className="soft">pick {now.number} of 10</span></> : 'All ten are in'}</span>
    <ol className="order" aria-label="Pick order">{sequence(board).map((p, i) => <li key={i} className={p.ours ? 'us' : 'them'} aria-current={phase === 'picks' && i === at ? 'step' : undefined}>
      {p.champion ? <Face patch={patch} champion={p.champion} name={name(p.champion)} theirs={!p.ours} now /> : <><span aria-hidden="true">{i + 1}</span><span className="hidden">{p.ours ? 'yours' : 'theirs'}</span></>}</li>)}</ol></div>
}

/** One ban after another: yours with advice, theirs to type in. */
function BanTurn({ set, back, onSlot, onSkip, ...rest }: Shared & { back: ReactNode; set: (b: Board) => void; onSlot: (s: Slot) => void; onSkip: () => void }) {
  const { board, tools } = rest, slot = nextBan(board)
  if (!slot || slot.team !== 'ban') return <><p>All ten bans are in. Press one on the board to change it.</p><div className="actions">{back}</div></>
  const ban = (c: string) => set(put(board, slot, c)), advice = slot.ours && tools.advisor
  return <>{advice && <Bans {...rest} onBan={ban} />}
    {(!advice || !phone()) && <Finder {...rest} slot={slot} label={slot.ours ? 'Ban any champion' : 'What did they ban?'} onChoose={ban} />}
    <div className="actions">{advice && phone() && <button onClick={() => onSlot(slot)}>Any champion</button>}<button onClick={onSkip}>Go to picks</button>{back}</div></>
}

/** The picks: on their turn enter what they took, on yours see what fits it best. */
function PickTurn({ now, set, back, drafts, onSlot, ...rest }: Shared & { back: ReactNode; now: ReturnType<typeof turn>; set: (b: Board) => void; drafts: SavedDraft[]; onSlot: (s: Slot) => void }) {
  const { board, tools } = rest, open = board.theirs.findIndex((e) => !e), pick = (seat: Seat, c: string) => set(put(board, { team: 'ours', seat }, c))
  const last = back && <div className="actions">{back}</div>
  if (!now) return <><p>All ten are in. {phone() ? 'See Builds for runes and items, and Checks for what to watch.' : 'See Runes and items, and Your five for what to watch.'}</p>{last}</>
  // A saved draft can have their five in without a pick order. Then what's left is yours.
  if (now.ours || open < 0) return tools.advisor ? <Picks {...rest} {...{ back, drafts }} onPick={pick} onSlot={onSlot} /> : <Finder {...rest} slot={{ team: 'ours', seat: ROLES.find((s) => !board.ours[s])! }} label={`Your ${SEAT_NAMES[ROLES.find((s) => !board.ours[s])!].toLowerCase()}`} onChoose={(c) => pick(ROLES.find((s) => !board.ours[s])!, c)} />
  return <><Finder {...rest} slot={{ team: 'theirs', i: open }} label="What did they pick?" onChoose={(c) => set(put(board, { team: 'theirs', i: open }, c))} />{tools.advisor && <Ahead {...rest} />}{last}</>
}

/** While they pick: what you would take now. It changes with what they choose. */
function Ahead({ tools, state }: Shared) {
  const best = useSlow(tools, state, 'next', (a) => ({ next: a.overview(state).next }))?.next?.best
  return <p className="soft">{best ? <>If they take nothing that changes it, your best next pick is <b>{tools.name(best.champion)} {SEAT_NAMES[best.role].toLowerCase()}</b>{best.estimate && `, ${pct(best.estimate.win)}`}.</> : 'Working out your next pick…'}</p>
}

/** Type a name or press a picture. Enter takes the first one. */
function Finder({ board, tools, patch, slot, label, onChoose }: Shared & { slot: Slot; label: string; onChoose: (c: string) => void }) {
  const [text, setText] = useState(''), field = useRef<HTMLInputElement>(null), key = JSON.stringify(slot), last = useRef(key)
  useEffect(() => { if (last.current === key) return; last.current = key; setText(''); if (!phone()) field.current?.focus({ preventScroll: true }) }, [key]) // ready for the next one
  const { found, typed } = useFound(board, tools, slot, text)
  return <form className="finder" onSubmit={(e) => { e.preventDefault(); if (typed && found[0]) onChoose(found[0]) }}>
    <label htmlFor="find">{label}</label><input ref={field} id="find" type="search" autoComplete="off" placeholder="Champion" value={text} onChange={(e) => setText(e.target.value)} />
    <Grid {...{ found, patch, tools }} onChoose={onChoose} /></form>
}
const Grid = ({ found, patch, tools, onChoose }: { found: string[]; patch: string; tools: Tools; onChoose: (c: string) => void }) => found.length
  ? <ul className="grid" aria-label="Champions">{found.map((c) => <li key={c}><button type="button" onClick={() => onChoose(c)}><Face patch={patch} champion={c} name="" now /><span>{tools.name(c)}</span></button></li>)}</ul> : <p>No free champion with that name.</p>

/** Free champions with this name, the ones played most first. */
function useFound(board: Board, tools: Tools, slot: Slot, text: string) {
  const gone = useMemo(() => taken(board, slot), [board, slot]), seat = slot.team === 'ours' ? slot.seat : null, letters = (x: string) => x.toLowerCase().replace(/[^a-z]/g, ''), typed = letters(text)
  const often = useMemo(() => new Map(tools.ids.map((c) => { const rows = tools.model.data?.byChampion.get(c) ?? []; return [c, seat ? (tools.model.data ? rows.find((r) => r.role === seat)?.games30 ?? 0 : roleShare(tools.model, c, seat)) : rows.reduce((x, r) => x + r.games30, 0)] })), [tools, seat])
  return { typed, found: tools.ids.filter((c) => !gone.has(c) && (letters(tools.name(c)).includes(typed) || letters(c).includes(typed))).sort((a, b) => +letters(tools.name(b)).startsWith(typed) - +letters(tools.name(a)).startsWith(typed) || often.get(b)! - often.get(a)!).slice(0, 15) }
}

const MINE = 'draft:seat'
/** Ripple in the draft: it knows the board, the bans and what the board suggests. */
function DraftChat({ group, now, phase, board, tools, state }: Shared & { group: Group; now: ReturnType<typeof turn>; phase: Phase }) {
  const [mine, setMine] = useState<Seat | ''>(() => { try { return ROLES.find((r) => r === localStorage.getItem(MINE)) ?? '' } catch { return '' } })
  const free = ROLES.filter((s) => !board.ours[s]), seat = mine && !board.ours[mine] ? mine : null
  const next = useSlow(tools, state, 'next', (a) => ({ at: a.overview(state).next })), own = useSlow(tools, state, { role: seat ?? free[0] ?? 'top', list: 'meta', limit: 5 }, (a) => (seat ? a.picks(state, seat, 'meta', 5) : []))
  const ban = nextBan(board), banning = phase === 'bans' && ban?.team === 'ban', at = next?.at
  const ideas = (own?.length ? own : at ? [at.best, ...(at.second ? [at.second] : []), ...at.others] : []).filter((p, i, all) => p.estimate && free.includes(p.role) && (!seat || p.role === seat) && all.findIndex((x) => x.champion === p.champion) === i).slice(0, 5).map((p) => ({ champion: p.champion, seat: ROLES.indexOf(p.role), win: p.estimate!.win }))
  const bans = useMemo(() => (banning && tools.advisor ? tools.advisor.overview(state, 'next').bans.slice(0, 5).map((b) => b.champion) : []), [banning, state, tools])
  const foes = assignEnemyRoles(state.theirPicks, tools.model), me = mine ? board.ours[mine] ?? null : null, across = foes.find((e) => e.role === mine)?.champion ?? foes[0]?.champion
  const teams = { ours: ROLES.flatMap((s) => board.ours[s] ?? []), theirs: board.theirs.flatMap((e) => e?.champion ?? []), me,
    seats: Object.fromEntries([...ROLES.flatMap((s, i) => (board.ours[s] ? [[board.ours[s], i]] : [])), ...foes.map((e) => [e.champion, ROLES.indexOf(e.role)])]) as Record<string, number>,
    draft: { side: board.side, turn: banning ? (ban.ours ? 'our ban' as const : 'their ban' as const) : !now ? 'done' as const : now.ours ? 'our pick' as const : 'their pick' as const, bans: state.bans, ideas, ban_ideas: bans, seat: mine ? ROLES.indexOf(mine) : null } }
  const starters = banning ? ['Who should we ban, and why?', 'What makes a good first pick?', 'Which champions are hard to lane against?']
    : me ? [`Which runes for ${tools.name(me)}${across ? ` into ${tools.name(across)}` : ''}?`, across ? `How do I play ${tools.name(me)} into ${tools.name(across)}?` : `Who counters ${tools.name(me)}?`, 'How does our team win fights?']
    : [seat ? `What should I pick ${seat === 'adc' ? 'bot' : seat}?` : 'What should we pick next?', across ? `How do we counter ${tools.name(across)}?` : 'What makes a good first pick?', 'What is our team missing?']
  return <><label className="mine">I play<select value={mine} onChange={(e) => { setMine(e.target.value as Seat | ''); try { localStorage.setItem(MINE, e.target.value) } catch { /* private browsing */ } }}><option value="">any role</option>{ROLES.map((s) => <option key={s} value={s}>{SEAT_NAMES[s].toLowerCase()}</option>)}</select></label>
    <Chat {...{ group, teams, starters }} /></>
}

const Waiting = () => <p>This needs more ranked games first. The board shows how many are in.</p>
const Range = ({ of }: { of: Estimate }) => <span className="soft">probably {Math.round(of.low!)} to {Math.round(of.high!)}%</span>

/** Plays drafts out a little at a time, so the page keeps answering clicks. Null until it's done. */
function useSlow<T>(tools: Tools, state: ReturnType<Tools['state']>, what: Slow, read: (a: NonNullable<Tools['advisor']>) => T): T | null {
  const [done, setDone] = useState<{ key: unknown; value: T } | null>(null), key = JSON.stringify([state, what])
  useEffect(() => {
    const a = tools.advisor
    if (!a) return
    let timer = 0
    const work = a.prepare!(state, what)[Symbol.iterator](), some = () => {
      const until = performance.now() + 12
      while (performance.now() < until) if (work.next().done) return setDone({ key, value: read(a) })
      timer = window.setTimeout(some)
    }
    timer = window.setTimeout(some)
    return () => clearTimeout(timer)
  }, [key, tools])
  return done?.key === key ? done.value : null
}

type Shared = { board: Board; tools: Tools; patch: string; state: ReturnType<Tools['state']>; china: China | null }
type List = 'pool' | 'meta' | 'super' | 'saved'

function Picks({ back, drafts, onPick, onSlot, ...shared }: Shared & { back: ReactNode; drafts: SavedDraft[]; onPick: (seat: Seat, champion: string) => void; onSlot: (s: Slot) => void }) {
  const { board, tools, patch, state, china } = shared, free = ROLES.filter((s) => !board.ours[s])
  const [wanted, setWanted] = useState<Seat | null>(null)
  const [list, setList] = useState<List>('pool')
  const [detail, setDetail] = useState<PickAdvice | null>(null)
  const next = useSlow(tools, state, 'next', (a) => ({ best: a.overview(state).next })), best = next?.best
  // Who should pick first, then next. The best partner for a double turn comes right after.
  const order = best ? [...new Set([best.best.role, ...(best.second ? [best.second.role] : []), ...best.others.map((o) => o.role), ...free])].filter((s) => free.includes(s)) : free
  const seat = wanted && free.includes(wanted) ? wanted : best?.best.role ?? null
  return <>
    <div className="answer">{!next ? <p role="status">Playing out the rest of the draft…</p> : !best ? <p>No numbers for these players yet.</p> : <>
      <Face patch={patch} champion={best.best.champion} name="" now />
      <p><b>{tools.name(best.best.champion)}</b> for {state.players[best.best.role].name}{best.best.estimate && <>, <b className="figure">{pct(best.best.estimate.win)}</b></>}<small>{[best.second && `Then ${tools.name(best.second.champion)} for ${state.players[best.second.role].name}.`, best.why, best.best.why].filter(Boolean).slice(0, 2).join(' ') || 'About average here.'}</small></p>
      <button className="main" onClick={() => onPick(best.best.role, best.best.champion)}>Pick<span className="hidden"> {tools.name(best.best.champion)}</span></button></>}</div>
    <div className="queue" role="group" aria-label="Who picks, in the best order">{order.map((s, i) => <button key={s} aria-pressed={s === seat} onClick={() => setWanted(s)}><b>{best && <span className="soft">{i + 1} </span>}{SEAT_NAMES[s]}</b><small>{board.players[s] ? state.players[s].name : 'Nobody'}</small></button>)}</div>
    <Choice label="Champions" value={list} options={[['pool', 'They play'], ['meta', 'All'], ...(china ? [['super', 'China'] as [string, string]] : []), ...(drafts.length ? [['saved', 'Saved'] as [string, string]] : [])]} onChange={(l) => setList(l as List)} />
    {seat && list === 'saved' && <FromSaved {...{ board, tools, patch, seat, drafts, onPick }} />}
    {seat && list !== 'saved' && <PickList key={seat + list} {...shared} {...{ seat, list, onPick }} onOpen={setDetail} />}
    {list === 'super' && china && <SuperCredit china={china} />}
    <div className="actions">{seat && <button onClick={() => onSlot({ team: 'ours', seat })}>Any champion</button>}{back}</div>
    {detail && <PickDetail pick={detail} {...shared} onClose={() => setDetail(null)} onPick={() => { onPick(detail.role, detail.champion); setDetail(null) }} />}
  </>
}
const SuperCredit = ({ china }: { china: China }) => <p className="soft">Super server, Solo Queue, {day(china.day)}: <a href="https://101.qq.com" rel="noreferrer" target="_blank">Tencent</a>. Not counted in the win chance.</p>
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** How this champion does into whoever they have in the same role, over all of China. Only its five best and worst are known. */
function inChina(china: China | null, state: Shared['state'], tools: Tools, champion: string, seat: Seat): string {
  const foe = assignEnemyRoles(state.theirPicks, tools.model).find((e) => e.role === seat)?.champion, lane = china?.lanes[`${champion}|${seat}`]
  const found = foe && lane && [...lane.good, ...lane.bad].find(([c]) => c === foe)
  return found ? `Wins ${Math.round(found[1])}% into ${tools.name(foe)} in China.` : ''
}
/** What their picks so far add to this champion, or take away. */
const intoThem = (p: PickAdvice) => p.parts.filter((x) => x.kind === 'lane' || x.kind === 'matchup').reduce((x, y) => x + y.points, 0)

function PickList({ board, tools, patch, state, china, seat, list, onOpen, onPick }: Shared & { seat: Seat; list: Exclude<List, 'saved'>; onOpen: (p: PickAdvice) => void; onPick: (seat: Seat, champion: string) => void }) {
  const best = useMemo(() => { const gone = taken(board, { team: 'ours', seat }); return (china?.rows ?? []).filter((r) => r.role === seat && r.picked >= 1 && !gone.has(r.champion)).sort((a, b) => b.win - a.win).slice(0, SHOWN) }, [china, board, seat])
  const from: PickSource = list === 'super' ? best.map((r) => r.champion) : list
  const found = useSlow(tools, state, { role: seat, list: from, limit: SHOWN }, (a) => a.picks(state, seat, from, SHOWN))
  if (!found) return <p role="status">Playing out the rest of the draft…</p>
  if (!found.length) return <p>{list === 'super' ? 'Nothing left here from the super server.' : `${state.players[seat].name} has no champion with five games here that is still free. Choose All to see the rest.`}</p>
  const met = state.theirPicks.length > 0
  return <ul className="rows picks">{found.map((p) => { const x = intoThem(p), there = list === 'super' ? best.find((r) => r.champion === p.champion) : undefined
    return <li key={p.champion}><button className="hit" onClick={() => onPick(p.role, p.champion)}><Face patch={patch} champion={p.champion} name="" /><span><b>{tools.name(p.champion)}</b><small>{there ? `Wins ${there.win.toFixed(1)}% there, in ${there.picked.toFixed(0)}% of games.` : [inChina(china, state, tools, p.champion, seat), p.why].filter(Boolean).join(' ') || 'About average here.'}</small></span>
      <span className="figures"><b>{p.estimate ? pct(p.estimate.win) : 'No data'}</b>{met && p.estimate && <small className={x < -0.05 ? 'short' : ''}>{signed(x)} into them</small>}</span></button><button className="why" onClick={() => onOpen(p)}>Why<span className="hidden"> {tools.name(p.champion)}</span></button></li> })}</ul>
}

/** What your saved drafts have in this role. The ones closest to what you've picked so far come first. */
function FromSaved({ board, tools, patch, seat, drafts, onPick }: Pick<Shared, 'board' | 'tools' | 'patch'> & { seat: Seat; drafts: SavedDraft[]; onPick: (seat: Seat, champion: string) => void }) {
  const gone = taken(board, { team: 'ours', seat })
  const fits = (d: SavedDraft) => ROLES.filter((s) => board.ours[s] && d.board.ours[s] === board.ours[s]).length
  const rows = new Map<string, SavedDraft[]>()
  for (const d of [...drafts].sort((a, b) => fits(b) - fits(a))) { const c = d.board.ours[seat]; if (c && !gone.has(c)) rows.set(c, [...(rows.get(c) ?? []), d]) }
  if (!rows.size) return <p>No saved draft has a free champion here.</p>
  return <ul className="rows picks">{[...rows].slice(0, SHOWN).map(([c, from]) => <li key={c}><button onClick={() => onPick(seat, c)}><Face patch={patch} champion={c} name="" /><span><b>{tools.name(c)}</b><small>{listed(from.slice(0, 2).map((d) => d.name))}{fits(from[0]!) > 0 && `, ${fits(from[0]!)} of your picks match`}</small></span></button></li>)}</ul>
}

function PickDetail({ pick, tools, state, china, onClose, onPick }: Shared & { pick: PickAdvice; onClose: () => void; onPick: () => void }) {
  const lanes = tools.advisor!.lanes!(pick.champion, pick.role), against = (x: { champion: string; points: number }[]) => listed(x.map((l) => tools.name(l.champion)))
  return <Dialog title={`${tools.name(pick.champion)} ${SEAT_NAMES[pick.role].toLowerCase()}`} onClose={onClose}>{(close) => <>
    {pick.estimate && <p><b>{pct(pick.estimate.win)}</b> to win with it, <Range of={pick.estimate} /></p>}
    {pick.parts.length > 0 && <table className="compare"><thead><tr><th scope="col">What it's made of</th><th scope="col">Points</th></tr></thead><tbody>{pick.parts.map((p, i) => <tr key={i}><th scope="row">{p.label}</th><td>{signed(p.points)}</td></tr>)}</tbody></table>}
    <p>{pick.own ? `${pick.player} won ${pick.own.wins} of ${pick.own.games} on it with this group. That isn't counted in the chance.` : `${pick.player} hasn't played it here in this group's games.`}</p>
    {lanes && (lanes.good.length > 0 || lanes.bad.length > 0) && <p>{lanes.good.length > 0 && <>Good lane into {against(lanes.good)}. </>}{lanes.bad.length > 0 && <>Hard lane into {against(lanes.bad)}.</>}</p>}
    {inChina(china, state, tools, pick.champion, pick.role) && <p>{inChina(china, state, tools, pick.champion, pick.role)} That isn't counted in the chance.</p>}
    <div className="actions"><button className="main" onClick={onPick}>Pick</button><button onClick={close}>Close</button></div></>}</Dialog>
}

function Bans({ board, tools, patch, state, china, onBan }: Shared & { onBan: (c: string) => void }) {
  const [list, setList] = useState('us')
  const advice = useMemo(() => tools.advisor!.overview(state, 'next'), [state, tools]), full = !nextBan(board)
  const often = useMemo(() => { const gone = taken(board, { team: 'ban', ours: true, i: -1 }), seen = new Set<string>(); return [...(china?.rows ?? [])].sort((a, b) => b.banned - a.banned || b.picked - a.picked).filter((r) => !gone.has(r.champion) && !seen.has(r.champion) && seen.add(r.champion)).slice(0, BANS) }, [china, board])
  const row = (c: string, text: string) => <li key={c + text}><span className="with-face"><Face patch={patch} champion={c} name="" /><span><b>{tools.name(c)}</b><br /><span className="tag">{text}</span></span></span><button disabled={full} onClick={() => onBan(c)}>Ban<span className="hidden"> {tools.name(c)}</span></button></li>
  return <><Choice label="Which bans" value={list} options={[['us', 'For you'], ['each', 'Players'], ['patch', 'Patch'], ...(china ? [['super', 'China'] as [string, string]] : [])]} onChange={setList} />
    <ul className="rows bans-list">{list === 'super' ? often.map((r) => row(r.champion, `${SEAT_NAMES[r.role]}, banned in ${r.banned.toFixed(0)}% of games, wins ${r.win.toFixed(1)}%`))
      : list === 'us' ? advice.bans.slice(0, BANS).map((b) => row(b.champion, b.why))
      : list === 'patch' ? advice.meta!.slice(0, BANS).map((b) => row(b.champion, `${SEAT_NAMES[b.role]}, wins ${b.win}%, in ${b.seen}% of games`))
      : advice.poolBans!.map((p) => row(p.bans[0]!.champion, `Hardest for ${whose(state.players[p.role].name)} ${tools.name(p.bans[0]!.against)}`))}</ul>
    {list === 'each' && !advice.poolBans!.length && <p>This needs players with games in their seats.</p>}{list === 'super' && china && <SuperCredit china={china} />}</>
}

const STATE = { warn: 'Look at this', ok: 'Fine', open: 'Too early' }
function Checks({ sheet, ...rest }: Parameters<typeof Counted>[0] & { sheet: ReactNode }) {
  const [show, setShow] = useState(rest.tools.advisor ? 'checks' : 'sheet')
  return <><Choice label="Show" value={show} options={[['checks', 'Checks'], ['steps', 'Pick by pick'], ['sheet', 'Game sheet']]} onChange={setShow} />
    {show === 'sheet' ? sheet : rest.tools.advisor ? <Counted {...rest} show={show} /> : <Waiting />}</>
}

function Counted({ tools, state, steps, show }: Shared & { steps: ReturnType<NonNullable<Tools['advisor']>['track']> | null; show?: string }) {
  const checks = useMemo(() => tools.advisor!.checks!(state).sort((a, b) => +(b.state === 'warn') - +(a.state === 'warn') || +(a.state === 'open') - +(b.state === 'open')), [state, tools])
  const [at, setAt] = useState(0), size = phone() ? 6 : 11, first = Math.min(at, Math.max(0, Math.ceil((steps?.length ?? 0) / size) - 1))
  return <>{show === 'checks' ? <ul className="rows">{checks.map((c, i) => <li key={i}><span>{c.text}{c.fix.length > 0 && <><br /><span className="tag">{listed(c.fix.slice(0, 3).map(tools.name))} would fix it</span></>}</span><span className={`tag${c.state === 'warn' ? ' short' : ''}`}>{STATE[c.state]}{c.points ? `, ${signed(c.points)}` : ''}</span></li>)}</ul>
      : !steps?.length ? <p>Each pick's effect on your win chance shows here.</p>
      : <><table className="compare"><thead><tr><th scope="col">Choice</th><th scope="col">Points</th><th scope="col">Chance</th></tr></thead><tbody>{steps.slice(first * size, (first + 1) * size).map((s, i) => <tr key={i}><th scope="row">{s.kind === 'side' ? `You are ${s.id}` : `${s.ours ? 'You' : 'They'} picked ${tools.name(s.id)}`}</th><td>{s.change === null ? 'No data' : signed(s.change)}</td><td>{s.noData ? 'No data' : pct(s.after.win)}</td></tr>)}</tbody></table><Pager page={first} pages={Math.ceil(steps.length / size)} onPage={setAt} /></>}</>
}

function SlotForm({ board, tools, patch, members, slot, onClose, onChange }: Shared & { members: Member[]; slot: Slot; onClose: () => void; onChange: (b: Board) => void }) {
  const [text, setText] = useState(''), had = inSlot(board, slot), field = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!phone()) field.current?.focus() }, []) // on phones the keyboard would cover the pictures
  const seat = slot.team === 'ours' ? slot.seat : null, { found, typed } = useFound(board, tools, slot, text)
  const title = slot.team === 'ours' ? `Your ${SEAT_NAMES[slot.seat].toLowerCase()}` : slot.team === 'theirs' ? `Enemy ${slot.i + 1}` : slot.ours ? 'Your ban' : 'Their ban'
  return <Dialog title={title} onClose={onClose}>{(close) => { const choose = (c: string | null) => { onChange(put(board, slot, c)); close() }
    return <form onSubmit={(e) => { e.preventDefault(); if (typed && found[0]) choose(found[0]) }}>
      {seat && <><label htmlFor="who">Player</label><select id="who" value={board.players[seat] ?? ''} onChange={(e) => onChange(seatPlayer(board, seat, e.target.value || null))}><option value="">Nobody yet</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></>}
      {slot.team === 'theirs' && had && <><label htmlFor="their-role">Role</label><select id="their-role" value={board.theirs[slot.i]?.role ?? ''} onChange={(e) => onChange(setEnemySeat(board, slot.i, (e.target.value || null) as Seat | null))}><option value="">Guess from the champion</option>{ROLES.map((s) => <option key={s} value={s}>{SEAT_NAMES[s]}</option>)}</select></>}
      {seat && had && <><label htmlFor="move">Move {tools.name(had)} to</label><select id="move" value={seat} onChange={(e) => { onChange(swap(board, seat, e.target.value as Seat)); close() }}>{ROLES.map((s) => <option key={s} value={s}>{SEAT_NAMES[s]}{board.ours[s] && s !== seat ? `, swap with ${tools.name(board.ours[s])}` : ''}</option>)}</select></>}
      <label htmlFor="champion">Champion</label><input ref={field} id="champion" type="search" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
      <Grid {...{ found, patch, tools }} onChoose={choose} />
      <div className="actions">{had && <button type="button" onClick={() => choose(null)}>Take {tools.name(had)} out</button>}<button type="button" onClick={close}>Close</button></div>
    </form> }}</Dialog>
}

function SaveForm({ group, board, tools, onClose, onSaved }: { group: Group; board: Board; tools: Tools; onClose: () => void; onSaved: () => Promise<void> }) {
  const mine = board.order.map((s) => tools.name(board.ours[s]!)), foe = board.theirs.find(Boolean)
  const [name, setName] = useState(`${mine.slice(0, 2).join(' and ') || 'Draft'}${foe ? ` into ${tools.name(foe.champion)}` : ''}`.slice(0, 60))
  const save = useAction(async () => { await api.saveDraft(group.id, name, board); await onSaved(); onClose() })
  return <Dialog title="Save this draft" onClose={onClose}>{(close) => <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
    {save.problem && <Problem>{save.problem}</Problem>}
    <label htmlFor="draft-name">Name</label><input id="draft-name" required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
    <p className="soft">Everyone in {group.name} can open it.</p>
    <div className="actions"><button className="main" disabled={save.busy}>Save</button><button type="button" onClick={close}>Cancel</button></div></form>}</Dialog>
}

function Saved({ group, drafts, onClose, onOpen, onChanged }: { group: Group; drafts: SavedDraft[]; onClose: () => void; onOpen: (d: SavedDraft) => void; onChanged: () => Promise<void> }) {
  const [page, setPage] = useState(0), pages = Math.ceil(drafts.length / 4), at = Math.min(page, Math.max(0, pages - 1))
  const remove = useAction(async (d: SavedDraft) => { await api.removeDraft(group.id, d.id); await onChanged() })
  return <Dialog title="Saved drafts" onClose={onClose}>{(close) => <>
    {remove.problem && <Problem>{remove.problem}</Problem>}
    <ul className="rows">{drafts.slice(at * 4, at * 4 + 4).map((d) => <li key={d.id}><span><button className="text" onClick={() => onOpen(d)}>{d.name}</button><br /><span className="tag">{d.author ?? 'Someone who left'}, {new Date(d.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></span>{d.can_delete && <button disabled={remove.busy} onClick={() => remove.run(d)}>Delete<span className="hidden"> {d.name}</span></button>}</li>)}</ul>
    {!drafts.length && <p>Nothing saved.</p>}
    <Pager page={at} pages={pages} onPage={setPage} />
    <div className="actions"><button onClick={close}>Close</button></div></>}</Dialog>
}
