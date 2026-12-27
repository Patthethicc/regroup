import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type Banned, type China, type DraftPage, type Group, type Member, type SavedDraft, type Team } from './api.ts'
import { Breakdown, checksOf, CheckList, listed, pct, PickByPick, Range, signed, useSlow, useSteps, type State } from './advice.tsx'
import { Choice, Dialog, Face, Pager, phone, Problem, splashOf, tall, useAction, Views } from './bits.tsx'
import { empty, inSlot, lineup, nextBan, phaseAfter, picksIn, put, ROLES, SEAT_NAMES, seatPlayer, sequence, setEnemySeat, swap, taken, toolsFor, turn, type Board, type Phase, type Seat, type Slot, type Tools } from './board.ts'
import { CollectingLine } from './Collecting.tsx'
import { Runes, useHelp, Who } from './plans.tsx'
import { Chat, Corner } from './Ripple.tsx'
import type { NextPick, PickAdvice, PickList as PickSource, Step } from './pregame/advice/types.ts'
import { assignEnemyRoles, roleShare } from './pregame/draft/suggest.ts'

const Shot = lazy(() => import('./Shot.tsx')), GameSheet = lazy(() => import('./GameSheet.tsx'))
type View = 'live' | 'board' | 'builds' | 'checks'
const VIEWS: [View, string][] = [['live', 'Draft'], ['board', 'Board'], ['builds', 'Runes'], ['checks', 'Checks']]
const SOLID = 10_000 // ranked games. In simulations the model gained about twice as much from here on as at 3,000
const SHOWN = phone() ? 3 : 5, BANS = phone() ? 3 : 5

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
/** What the match page opens with. */
export function toLive(group: Group, board: Board, foes: { champion: string; role: Seat }[]) {
  const ours = ROLES.flatMap((s) => board.ours[s] ?? []), mine = ROLES.find((r) => r === localStorage.getItem(MINE))
  try { localStorage.setItem(`live:${group.id}`, JSON.stringify({ ours, theirs: foes.map((f) => f.champion), me: (mine && board.ours[mine]) ?? ours[0] ?? null, side: board.side,
    seats: Object.fromEntries([...ROLES.flatMap((s, i) => (board.ours[s] ? [[board.ours[s], i]] : [])), ...foes.map((f) => [f.champion, ROLES.indexOf(f.role)])]) })) } catch { /* private browsing: the page starts empty */ }
}

function Room({ group, members, teams, page, refresh, onBack }: { group: Group; members: Member[]; teams: Team[]; page: DraftPage; refresh: () => Promise<void>; onBack: () => void }) {
  const tools = useMemo(() => toolsFor(page, members), [page.tables, page.players, members])
  const key = `draft:${group.id}`
  const [boards, setBoards] = useState(() => restore(key, { ...empty(), players: lineup(teams, members, page.players) }))
  const [view, setView] = useState<View>('live')
  const [slot, setSlot] = useState<Slot | null>(null)
  const [open, setOpen] = useState<'save' | 'saved' | 'start' | 'checks' | null>(() => { try { return localStorage.getItem(key) ? null : 'start' } catch { return null } })
  const [shot, setShot] = useState(false), [asking, setAsking] = useState(false)
  const board = boards.at(-1)!, [phase, setPhase] = useState<Phase>(() => (picksIn(board) || !nextBan(board) ? 'picks' : 'bans')), set = (b: Board) => {
    setPhase(phaseAfter(board, b, phase))
    if (nextBan(board) && !nextBan(b) && !b.order.length && !b.theirs.some(Boolean)) setAsking(true) // the bans are done, so who picks first?
    setBoards([...boards.slice(-40), b]); try { localStorage.setItem(key, JSON.stringify(b)) } catch { /* private browsing */ } }
  const undo = () => { const left = boards.slice(0, -1); setBoards(left); setPhase(phaseAfter(board, left.at(-1)!, nextBan(left.at(-1)!) && !picksIn(left.at(-1)!) ? 'bans' : phase)); try { localStorage.setItem(key, JSON.stringify(left.at(-1))) } catch { /* as above */ } }
  const now = turn(board, tools), patch = tools.model.data?.meta.patch ?? '16.24', state = useMemo(() => tools.state(board), [board, tools])
  const some = picksIn(board) > 0, foes = useMemo(() => assignEnemyRoles(state.theirPicks, tools.model), [state, tools])
  const [chat, setChat] = useState(false)
  useEffect(() => { api.live(group.id).then((s) => setChat(s.chat), () => {}) }, []) // without a model the board works as before
  const made = useMemo(() => [...board.order.map((role) => ({ ours: true, champion: board.ours[role]!, role })), ...board.theirs.flatMap((e) => (e ? [{ ours: false, champion: e.champion, role: e.role }] : []))], [board])
  const steps = useSteps(tools, state, made)
  const chance = steps && !steps.at(-1)?.noData ? steps.at(-1)?.after : null
  const shared = { board, tools, patch, state, china: page.china ?? null }
  const small = phone(), turnTo = (to: Phase) => { setPhase(to); if (to === 'picks' && !some) setAsking(true) }
  const warned = tools.advisor && some ? checksOf(tools, state).filter((c) => c.state === 'warn').length : 0
  const odds = <p className="chance" role="status">{!tools.advisor ? <>Reading ranked games: {page.collected.toLocaleString()} of {page.needed.toLocaleString()}. Win chances and advice appear after that.</>
    : !some ? 'The win chance starts with the first pick.'
    : steps?.at(-1)?.noData ? 'No win chance: one of these champions is too rare in its role.'
    : chance ? <><b>{pct(chance.win)}</b> to win <span className="sure"><Range of={chance} />{page.collected < SOLID && <span className="soft">, early numbers</span>}</span></> : 'Working it out…'}
    {chance && some && !steps?.at(-1)?.noData && <><span className="score" aria-hidden="true"><i style={{ width: `${chance.win}%` }} /><em style={{ left: `${chance.low}%`, right: `${100 - chance.high!}%` }} /></span><b className="lost not-phone" aria-hidden="true">{pct(100 - chance.win)}</b></>}</p>
  const nextSlot = phase === 'bans' ? nextBan(board) : null
  // Who is up: on your turn every open seat could be, on theirs the next empty one.
  const theirNext = phase === 'picks' && now && !now.ours ? board.theirs.findIndex((e) => !e) : -1
  const after = (of: (s: Step) => boolean) => { const s = steps?.find((x) => x.kind === 'pick' && of(x)); return s && !s.noData && s.change !== null ? <span className="after"><b className={s.change < 0 ? 'short' : ''}>{signed(s.change)}</b> {pct(s.after.win)}</span> : null }
  const undoButton = <button disabled={boards.length < 2} onClick={undo}>Undo</button>, bansButton = phase === 'picks' && <button onClick={() => setPhase('bans')}>Back to bans</button>
  const sheet = <Suspense fallback={<p role="status">Loading…</p>}><GameSheet {...{ group, members, board, patch }} name={tools.name} /></Suspense>
  const checks = <Checks {...shared} {...{ steps, foes, sheet }} />, start = () => { toLive(group, board, foes); location.hash = 'live' }
  const flow = phase === 'bans' ? <BanTurn {...shared} {...{ group, set }} onSlot={setSlot} onSkip={() => turnTo('picks')} /> : <PickTurn {...shared} {...{ group, now, set, foes }} drafts={page.drafts} onSlot={setSlot} onStart={start} onSave={group.role === 'viewer' ? undefined : () => setOpen('save')} />

  return <div className={`report parts draft ${phase === 'bans' ? 'banning' : ''}`} data-view={small ? view : undefined}>
    <header><button className="quiet back" onClick={onBack}>All games</button><h1>Draft</h1>
      <p className="soft">For practice{tools.advisor ? `, from ${page.collected.toLocaleString()} ranked games` : ' between games'}{tools.advisor && page.live && page.live !== patch && `. Patch ${page.live} is out, but these numbers are still from ${patch}`}</p><CollectingLine />{chat && <Corner><DraftChat {...{ group, now, phase }} {...shared} /></Corner>}</header>
    {small && <Views label="Parts of the draft" view={view} views={VIEWS} onView={setView} />}
    <section data-part="board" aria-label="Board">
      <div className="bans">{(['ours', 'theirs'] as const).map((k) => <ol key={k} aria-label={k === 'ours' ? 'Your bans' : 'Their bans'}>{board.bans[k].map((c, i) =>
        <li key={i}><button className={`ban${nextSlot?.team === 'ban' && nextSlot.ours === (k === 'ours') && nextSlot.i === i ? ' up' : ''}`} aria-label={`${k === 'ours' ? 'Your' : 'Their'} ban ${i + 1}: ${c ? tools.name(c) : 'empty'}`} onClick={() => setSlot({ team: 'ban', ours: k === 'ours', i })}>{c && <Face patch={patch} champion={c} name="" now />}</button></li>)}</ol>)}</div>
      <div className="mid-row"><button className={`first-pick ${board.side}`} onClick={() => set({ ...board, side: board.side === 'blue' ? 'red' : 'blue' })}><span>{board.side === 'blue' ? 'Blue, you pick first' : 'Red, they pick first'}</span><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" /></svg><span className="hidden">, change sides</span></button>
        {!small && odds}{!small && <div className="tools-row">{tools.advisor && <button onClick={() => setOpen('checks')}>Team checks{warned > 0 && <span className="num them">{warned}<span className="hidden"> to look at</span></span>}</button>}{bansButton}{undoButton}</div>}</div>
      <div className="sides">
        <ol aria-label="Your team">{ROLES.map((seat) => { const c = board.ours[seat], who = members.find((m) => m.id === board.players[seat])?.name
          return <li key={seat}><button className={`seat${phase === 'picks' && now?.ours && !c ? ' up' : ''}`} onClick={() => setSlot({ team: 'ours', seat })}>{c && !small && <img className="art" src={tall(c)} alt="" />}{c ? <Face patch={patch} champion={c} name="" now /> : <i className="blank" />}<span><b>{c ? tools.name(c) : SEAT_NAMES[seat]}</b><small>{c ? `${SEAT_NAMES[seat]}, ` : ''}{who ?? 'nobody yet'}</small>{c && after((s) => s.ours && s.id === c)}</span></button></li> })}</ol>
        <ol aria-label="Their team">{board.theirs.map((e, i) => { const at = e && foes.find((x) => x.champion === e.champion)
          return <li key={i}><button className={`seat${i === theirNext ? ' up' : ''}`} onClick={() => setSlot({ team: 'theirs', i })}>{e && !small && <img className="art" src={tall(e.champion)} alt="" />}{e ? <Face patch={patch} champion={e.champion} name="" theirs now /> : <i className="blank them" />}<span><b>{e ? tools.name(e.champion) : `Enemy ${i + 1}`}</b><small>{at ? `${SEAT_NAMES[at.role]}${at.sure ? '' : '?'}` : i === theirNext ? 'picking now' : 'not picked'}</small>{e && after((s) => !s.ours && s.id === e.champion)}</span></button></li> })}</ol>
      </div>
      <div className="actions"><button onClick={() => setOpen('start')}>New draft</button>
        {!small && <button onClick={() => setShot(true)}>Screenshot</button>}
        {group.role !== 'viewer' && <button disabled={!some} onClick={() => setOpen('save')}>Save</button>}<button disabled={!page.drafts.length} onClick={() => setOpen('saved')}>Saved</button></div>
    </section>
    <section data-part="live" aria-labelledby="live"><h2 id="live" className="hidden">Live draft</h2>
      {small && (some || !tools.advisor) && odds}
      {flow}
      {small && <div className="actions">{bansButton}{undoButton}</div>}
    </section>
    {small && <><section data-part="builds" aria-labelledby="builds"><h2 id="builds">Runes</h2><RunePanel {...shared} {...{ group, foes }} /></section>
      <section data-part="checks" aria-labelledby="checks"><h2 id="checks">Your five</h2>{checks}</section></>}
    <Suspense fallback={null}>{shot && <Shot {...{ board, tools, patch }} onClose={() => setShot(false)} onAccept={set} />}</Suspense>
    {asking && !shot && !slot && open !== 'start' && <Dialog title="Which side are you on?" onClose={() => setAsking(false)}>{(close) => <div className="which-side">{([['blue', 'Blue side', 'You pick first'], ['red', 'Red side', 'They pick first']] as const).map(([side, name, first]) =>
      <button key={side} className={side} onClick={() => { if (side !== board.side) set({ ...board, side }); close() }}><b>{name}</b><small>{first}</small></button>)}</div>}</Dialog>}
    {slot && <SlotForm {...shared} members={members} slot={slot} onClose={() => setSlot(null)} onChange={set} />}
    {open === 'start' && <Start {...{ board, members, small }} used={some || state.bans.length > 0} onClose={() => setOpen(null)} onStart={(players, how) => { set({ ...empty(board), players }); setPhase(how === 'picks' ? 'picks' : 'bans'); setView('live'); if (how === 'picks') setAsking(true); if (how === 'shot') setShot(true) }} />}
    {open === 'checks' && <Dialog title="Your five" onClose={() => setOpen(null)}>{(close) => <>{checks}<div className="actions"><button onClick={close}>Close</button></div></>}</Dialog>}
    {open === 'save' && <SaveForm group={group} board={board} tools={tools} onClose={() => setOpen(null)} onSaved={refresh} />}
    {open === 'saved' && <Saved group={group} drafts={page.drafts} onClose={() => setOpen(null)} onOpen={(d) => { set(d.board); setPhase('picks'); setOpen(null) }} onChanged={refresh} />}
  </div>
}

/** The first step: who plays which role. Then bans, or straight to the picks. */
function Start({ board, members, small, used, onClose, onStart }: { board: Board; members: Member[]; small: boolean; used: boolean; onClose: () => void; onStart: (players: Board['players'], how: 'bans' | 'picks' | 'shot') => void }) {
  const [seats, setSeats] = useState(board)
  return <Dialog title="Who's playing?" onClose={onClose}>{(close) => { const go = (how: 'bans' | 'picks' | 'shot') => { close(); onStart(seats.players, how) }
    return <form onSubmit={(e) => { e.preventDefault(); go('bans') }}>
      <div className="who-plays">{ROLES.map((s) => <label key={s}>{SEAT_NAMES[s]}<select value={seats.players[s] ?? ''} onChange={(e) => setSeats(seatPlayer(seats, s, e.target.value || null))}><option value="">Nobody yet</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>)}</div>
      {used && <p className="soft">This clears the board. Save the draft first if you want to keep it.</p>}
      <div className="actions"><button className="main">Start with bans</button><button type="button" onClick={() => go('picks')}>Skip to picks</button>{!small && <button type="button" onClick={() => go('shot')}>Use a screenshot</button>}</div></form> }}</Dialog>
}

/** The one thing to do now, over the champion it is about. */
function Answer({ tone = '', art, status, title, about, figure, figureText, actions, others }: { tone?: string; art?: string; status: ReactNode; title: ReactNode; about?: ReactNode; figure?: string; figureText?: string; actions?: ReactNode; others?: ReactNode }) {
  return <div className={`answer ${tone}${art ? '' : ' plain'}`}>{art && <img className="art" src={splashOf(art)} alt="" key={art} />}
    <div className="say"><p className="now" role="status">{status}</p><p className="title">{title}</p>{about && <p className="about">{about}</p>}</div>
    {figure && <p className="figure"><b>{figure}</b><small>{figureText}</small></p>}{actions && <div className="actions">{actions}</div>}{others}</div>
}

/** The ten picks in order: whose each one is, and what was picked. */
const Order = ({ board, patch, at, name }: { board: Board; patch: string; at: number; name: Tools['name'] }) =>
  <ol className="order" aria-label="Pick order">{sequence(board).map((p, i) => <li key={i} className={p.ours ? 'us' : 'them'} aria-current={i === at ? 'step' : undefined}>
    {p.champion ? <Face patch={patch} champion={p.champion} name={name(p.champion)} theirs={!p.ours} now /> : <><span aria-hidden="true">{i + 1}</span><span className="hidden">{p.ours ? 'yours' : 'theirs'}</span></>}</li>)}</ol>

/** One ban after another: yours with advice, theirs to type in. */
function BanTurn({ group, set, onSlot, onSkip, ...rest }: Shared & { group: Group; set: (b: Board) => void; onSlot: (s: Slot) => void; onSkip: () => void }) {
  const { board, tools, state } = rest, slot = nextBan(board), skip = <button onClick={onSkip}>Go to picks</button>
  const advice = useMemo(() => tools.advisor?.overview(state, 'next') ?? null, [state, tools])
  if (!slot || slot.team !== 'ban') return <><Answer tone="bad" status="All bans are in" title="On to the picks" about="Press a ban on the board to change it." actions={<button className="main" onClick={onSkip}>Go to picks</button>} /></>
  const ban = (c: string) => set(put(board, slot, c)), best = slot.ours ? advice?.bans[0] : undefined
  const status = <>{slot.ours ? 'Your ban' : 'Their ban'} <span className="soft">{slot.i + 1} of 5</span></>
  return <>{best ? <Answer tone="bad" art={best.champion} status={status} title={tools.name(best.champion)} about={best.why} figure={best.points ? `+${best.points.toFixed(2)}` : undefined} figureText="win chance points" actions={<><button className="main" onClick={() => ban(best.champion)}>Ban {tools.name(best.champion)}</button>{skip}</>} />
      : <Answer tone="bad" status={status} title={slot.ours ? 'Who do you ban?' : 'Enter their ban'} about={slot.ours ? 'Pick any champion below.' : 'Type a name or press a picture. Nothing to enter? Go to the picks.'} actions={skip} />}
    {slot.ours && advice && <Bans {...rest} {...{ group, advice }} onBan={ban} />}
    {!(best && phone()) ? <Finder {...rest} slot={slot} label={slot.ours ? 'Ban any champion' : 'What did they ban?'} onChoose={ban} /> : <div className="actions"><button onClick={() => onSlot(slot)}>Any champion</button></div>}</>
}

/** The picks: on their turn enter what they took, on yours see what fits it best. */
function PickTurn({ group, now, set, drafts, foes, onSlot, onStart, onSave, ...rest }: Shared & { group: Group; now: ReturnType<typeof turn>; set: (b: Board) => void; drafts: SavedDraft[]; foes: Foes; onSlot: (s: Slot) => void; onStart: () => void; onSave?: () => void }) {
  const { board, tools, patch } = rest, open = board.theirs.findIndex((e) => !e), pick = (seat: Seat, c: string) => set(put(board, { team: 'ours', seat }, c)), small = phone()
  const order = <Order {...{ board, patch }} name={tools.name} at={now ? now.number - 1 : -1} />, panel = !small && <div className="side-panel"><h3>Runes</h3><RunePanel {...rest} {...{ group, foes }} /></div>
  if (!now) return <><Answer status="All ten are in" title="The draft is in" about="See what to buy, which runes to take and what to watch out for." actions={<><button className="main" onClick={onStart}>Open runes and items</button>{onSave && <button onClick={onSave}>Save</button>}</>} />{order}{!small && <div className="with-side"><div>{tools.advisor && <><h3>Check your five</h3><CheckList {...rest} /></>}</div>{panel}</div>}</>
  const status = <>{now.ours ? 'Your turn' : 'Their turn'} <span className="soft">pick {now.number} of 10</span></>, seat = ROLES.find((s) => !board.ours[s])!
  // A saved draft can have their five in without a pick order. Then what's left is yours.
  if (now.ours || open < 0) return tools.advisor ? <Picks {...rest} {...{ group, drafts, status, order, foes }} onPick={pick} onSlot={onSlot} />
    : <><Answer status={status} title={`Pick your ${SEAT_NAMES[seat].toLowerCase()}`} about="Advice appears once enough ranked games are in." />{order}<Finder {...rest} slot={{ team: 'ours', seat }} label={`Your ${SEAT_NAMES[seat].toLowerCase()}`} onChoose={(c) => pick(seat, c)} /></>
  return <><Answer tone="bad" status={status} title={`Enter their ${NTH[open]} pick`} about={tools.advisor && <Ahead {...rest} />} />{order}
    <div className="with-side their"><Finder {...rest} slot={{ team: 'theirs', i: open }} label="What did they pick?" onChoose={(c) => set(put(board, { team: 'theirs', i: open }, c))} />{state(board) && panel}</div></>
}
const NTH = ['first', 'second', 'third', 'fourth', 'last'], state = (b: Board) => Object.keys(b.ours).length > 0
type Foes = ReturnType<typeof assignEnemyRoles>

/** Runes for whoever is in, and for the pick the board suggests. */
function RunePanel({ group, board, tools, patch, foes, idea }: Shared & { group: Group; foes: Foes; idea?: { seat: Seat; champion: string } | null }) {
  const { help, problem, again } = useHelp(group), [wanted, setWanted] = useState<Seat | null>(null)
  const champions = { ...board.ours, ...(idea && !board.ours[idea.seat] ? { [idea.seat]: idea.champion } : {}) }, seats = ROLES.filter((s) => champions[s]), at = wanted && champions[wanted] ? wanted : idea?.seat ?? seats[0]
  useEffect(() => { setWanted(null) }, [idea?.seat, idea?.champion])
  if (problem) return <><Problem>{problem}</Problem><button onClick={again}>Try again</button></>
  if (!help) return <p role="status">Loading…</p>
  if (!at) return <p>Runes show here once you have a champion.</p>
  return <>{seats.length > 1 && <Who {...{ seats, at, champions, patch }} name={tools.name} onSeat={setWanted} />}<p className="who-name"><b>{tools.name(champions[at]!)}</b> <span className="soft">{SEAT_NAMES[at].toLowerCase()}{at === idea?.seat && ', if you pick it'}</span></p>
    <Runes key={at + champions[at]} {...{ help, foes }} champion={champions[at]!} seat={at} name={tools.name} /></>
}

/** While they pick: what you would take now. It changes with what they choose. */
function Ahead({ tools, state }: Shared) {
  const best = useSlow(tools, state, 'next', (a) => ({ next: a.overview(state).next }))?.next?.best
  return <>{best ? <>If they take nothing that changes it, your best next pick is <b>{tools.name(best.champion)} {SEAT_NAMES[best.role].toLowerCase()}</b>{best.estimate && `, ${pct(best.estimate.win)}`}.</> : 'Working out your next pick…'}</>
}

/** Type a name or press a picture. Enter takes the first one. */
function Finder({ board, tools, patch, slot, label, onChoose }: Shared & { slot: Slot; label: string; onChoose: (c: string) => void }) {
  const [text, setText] = useState(''), field = useRef<HTMLInputElement>(null), key = JSON.stringify(slot), last = useRef(key)
  useEffect(() => { if (last.current === key) return; last.current = key; setText(''); if (!phone()) field.current?.focus({ preventScroll: true }) }, [key]) // ready for the next one
  const { found, typed, gone } = useFound(board, tools, slot, text), all = useMemo(() => [...tools.ids].sort((a, b) => tools.name(a).localeCompare(tools.name(b))), [tools])
  return <form className="finder" onSubmit={(e) => { e.preventDefault(); if (typed && found[0]) onChoose(found[0]) }}>
    <label htmlFor="find">{label}</label><input ref={field} id="find" type="search" autoComplete="off" placeholder="Champion" value={text} onChange={(e) => setText(e.target.value)} />
    {typed || phone() ? <Grid {...{ found, patch, tools }} onChoose={onChoose} />
      : <ul className="everyone" aria-label="Champions">{all.map((c) => <li key={c}><button type="button" title={tools.name(c)} disabled={gone.has(c)} onClick={() => onChoose(c)}><Face patch={patch} champion={c} name={tools.name(c)} /></button></li>)}</ul>}</form>
}
const Grid = ({ found, patch, tools, onChoose }: { found: string[]; patch: string; tools: Tools; onChoose: (c: string) => void }) => found.length
  ? <ul className="grid" aria-label="Champions">{found.map((c) => <li key={c}><button type="button" onClick={() => onChoose(c)}><Face patch={patch} champion={c} name="" now /><span>{tools.name(c)}</span></button></li>)}</ul> : <p>No free champion with that name.</p>

/** Free champions with this name, the ones played most first. */
function useFound(board: Board, tools: Tools, slot: Slot, text: string) {
  const gone = useMemo(() => taken(board, slot), [board, slot]), seat = slot.team === 'ours' ? slot.seat : null, letters = (x: string) => x.toLowerCase().replace(/[^a-z]/g, ''), typed = letters(text)
  const often = useMemo(() => new Map(tools.ids.map((c) => { const rows = tools.model.data?.byChampion.get(c) ?? []; return [c, seat ? (tools.model.data ? rows.find((r) => r.role === seat)?.games30 ?? 0 : roleShare(tools.model, c, seat)) : rows.reduce((x, r) => x + r.games30, 0)] })), [tools, seat])
  return { typed, gone, found: tools.ids.filter((c) => !gone.has(c) && (letters(tools.name(c)).includes(typed) || letters(c).includes(typed))).sort((a, b) => +letters(tools.name(b)).startsWith(typed) - +letters(tools.name(a)).startsWith(typed) || often.get(b)! - often.get(a)!).slice(0, 15) }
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
type Shared = { board: Board; tools: Tools; patch: string; state: State; china: China | null }
type List = 'pool' | 'meta' | 'super' | 'saved'

function Picks({ group, drafts, status, order, foes, onPick, onSlot, ...shared }: Shared & { group: Group; drafts: SavedDraft[]; status: ReactNode; order: ReactNode; foes: Foes; onPick: (seat: Seat, champion: string) => void; onSlot: (s: Slot) => void }) {
  const { board, tools, state, china } = shared, free = ROLES.filter((s) => !board.ours[s]), small = phone(), met = state.theirPicks.length > 0
  const [wanted, setWanted] = useState<Seat | null>(null)
  const [list, setList] = useState<List>(small ? 'pool' : 'meta')
  const [detail, setDetail] = useState<PickAdvice | null>(null)
  const next = useSlow(tools, state, 'next', (a) => ({ best: a.overview(state).next as NextPick | null })), best = next?.best
  // Who should pick first, then next. The best partner for a double turn comes right after.
  const turns = best ? [...new Set([best.best.role, ...(best.second ? [best.second.role] : []), ...best.others.map((o) => o.role), ...free])].filter((s) => free.includes(s)) : free
  const seat = wanted && free.includes(wanted) ? wanted : best?.best.role ?? null, first = best?.best
  const others = best ? [...(best.second ? [best.second] : []), ...best.others].filter((o, i, all) => o.champion !== first!.champion && all.findIndex((x) => x.champion === o.champion) === i).slice(0, 3) : []
  const lists: [string, string][] = [...(small ? [['pool', 'They play'] as [string, string]] : []), ['meta', 'All'], ...(china ? [['super', 'China'] as [string, string]] : []), ...(drafts.length ? [['saved', 'Saved'] as [string, string]] : [])]
  const rows = (l: List) => seat && (l === 'saved' ? <FromSaved {...shared} {...{ seat, drafts, onPick }} /> : <PickList key={seat + l} {...shared} {...{ seat, onPick }} list={l} onOpen={setDetail} />)
  return <>
    {!next ? <Answer status={status} title="Finding your best pick" about="Playing out the rest of the draft…" /> : !first ? <Answer status={status} title="Your pick" about="No numbers for these players yet." />
      : <Answer art={first.champion} status={status} title={tools.name(first.champion)} about={<><b>{state.players[first.role].name}, {SEAT_NAMES[first.role].toLowerCase()}.</b> {[best!.second && `Then ${tools.name(best!.second.champion)} for ${state.players[best!.second.role].name}.`, best!.why, first.why].filter(Boolean).slice(0, 2).join(' ') || 'About average here.'}</>}
          figure={first.estimate ? pct(first.estimate.win) : undefined} figureText="to win with it" actions={<button className="main" onClick={() => onPick(first.role, first.champion)}>Pick {tools.name(first.champion)}</button>}
          others={others.length > 0 && !small && <div className="others"><h3>Or next</h3><ul>{others.map((o) => <li key={o.champion}><button onClick={() => onPick(o.role, o.champion)}><Face patch={shared.patch} champion={o.champion} name="" now /><span><b>{tools.name(o.champion)}</b><small>{SEAT_NAMES[o.role]}, {state.players[o.role].name}</small></span>{o.estimate && <b>{pct(o.estimate.win)}</b>}</button></li>)}</ul></div>} />}
    {order}
    <div className="with-side"><div>
      <div className="queue" role="group" aria-label="Who picks, in the best order">{turns.map((s, i) => <button key={s} aria-pressed={s === seat} onClick={() => setWanted(s)}><b>{best && <span className="soft">{i + 1} </span>}{SEAT_NAMES[s]}</b><small>{board.players[s] ? state.players[s].name : 'Nobody'}</small></button>)}</div>
      {small ? <><Choice label="Champions" value={list} options={lists} onChange={(l) => setList(l as List)} />{rows(list)}</>
        : <div className="two-lists"><section aria-labelledby="from-ours"><h3 id="from-ours">{seat && board.players[seat] ? `What ${state.players[seat].name} plays` : 'What they play'}</h3>{rows('pool')}</section>
          <section aria-labelledby="from-all"><div className="list-head"><h3 id="from-all">{list === 'super' ? 'Super server' : list === 'saved' ? 'Your saved drafts' : met ? 'Best into their picks' : 'Best of all'}</h3>{lists.length > 1 && <Choice label="Champions" value={list} options={lists} onChange={(l) => setList(l as List)} />}</div>{rows(list)}</section></div>}
      {list === 'super' && china && <SuperCredit china={china} />}
      {seat && (small ? <div className="actions"><button onClick={() => onSlot({ team: 'ours', seat })}>Any champion</button></div> : <Finder {...shared} slot={{ team: 'ours', seat }} label={`Any champion for ${SEAT_NAMES[seat].toLowerCase()}`} onChoose={(c) => onPick(seat, c)} />)}
    </div>{!small && <div className="side-panel"><h3>Runes</h3><RunePanel {...shared} {...{ group, foes }} idea={first ? { seat: first.role, champion: first.champion } : null} /></div>}</div>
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
      <span className="figures"><b>{p.estimate ? pct(p.estimate.win) : 'No data'}</b>{met && p.estimate && Math.abs(x) >= 0.1 && <small className={x < -0.05 ? 'short' : ''}>{signed(x)} into them</small>}</span></button><button className="why" onClick={() => onOpen(p)}>Why<span className="hidden"> {tools.name(p.champion)}</span></button></li> })}</ul>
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

type BanAdvice = ReturnType<NonNullable<Tools['advisor']>['overview']>
function Bans({ group, board, tools, patch, state, china, advice, onBan }: Shared & { group: Group; advice: BanAdvice; onBan: (c: string) => void }) {
  const [list, setList] = useState('us'), [banned, setBanned] = useState<Banned | null>(null)
  useEffect(() => { api.banned(group.id).then(setBanned, () => {}) }, []) // the rest works without it
  const free = useMemo(() => { const gone = taken(board, { team: 'ban', ours: true, i: -1 }), seen = new Set<string>(); return (c: string) => !gone.has(c) && !seen.has(c) && !!seen.add(c) }, [china, board, banned])
  const often = useMemo(() => [...(china?.rows ?? [])].sort((a, b) => b.banned - a.banned || b.picked - a.picked).filter((r) => free(r.champion)).slice(0, BANS), [free])
  const gone = taken(board, { team: 'ban', ours: true, i: -1 }), most = (rows: [string, number][] | undefined, of = 100) => (rows ?? []).filter(([c]) => !gone.has(c)).slice(0, 5).map(([c, n]): [string, string] => [c, `${Math.round((100 * n) / of)}%`])
  const row = (c: string, text: string, points?: number | null) => <li key={c + text}><span className="with-face"><Face patch={patch} champion={c} name="" /><span><b>{tools.name(c)}</b><br /><span className="tag">{text}</span></span></span>{points ? <b className="points">+{points.toFixed(2)}</b> : null}<button onClick={() => onBan(c)}>Ban<span className="hidden"> {tools.name(c)}</span></button></li>
  const us = advice.bans.slice(phone() ? 1 : 0, (phone() ? 1 : 0) + BANS).map((b) => row(b.champion, b.why, b.points)), now = advice.meta!.slice(0, BANS).map((b) => row(b.champion, `${SEAT_NAMES[b.role]}, wins ${b.win}%, in ${b.seen}% of games`))
  const each = advice.poolBans!.map((p) => <li key={p.role}><h4>{state.players[p.role].name}</h4>{p.bans.map((b) => <button key={b.champion} onClick={() => onBan(b.champion)}><Face patch={patch} champion={b.champion} name="" /><span><span className="hidden">Ban </span><b>{tools.name(b.champion)}</b><small>hard for {tools.name(b.against)}</small></span></button>)}</li>)
  const strips = ([['Ranked bans most', most(banned?.ranked)], ['The super server bans most', often.map((r) => [r.champion, `${Math.round(r.banned)}%`])], ['You ban most', most(banned?.ours, banned?.games)]] as [string, [string, string][]][]).filter(([, x]) => x.length)
    .map(([title, rows]) => <section key={title} aria-label={title}><h3>{title}</h3><ul className="most">{rows.map(([c, n]) => <li key={c}><button onClick={() => onBan(c)}><Face patch={patch} champion={c} name="" /><span className="hidden">Ban {tools.name(c)}, </span>{n}</button></li>)}</ul></section>)
  const none = <p>This needs players with games in their seats.</p>, credit = china && often.length > 0 && <SuperCredit china={china} />
  if (phone()) return <><Choice label="Which bans" value={list} options={[['us', 'For you'], ['each', 'Players'], ['patch', 'Patch'], ['most', 'Often']]} onChange={setList} />
    {list === 'us' ? <ul className="rows bans-list">{us}</ul> : list === 'patch' ? <ul className="rows bans-list">{now}</ul> : list === 'each' ? each.length ? <ul className="each">{each}</ul> : none : strips.length ? <>{strips}{credit}</> : <p>No bans counted yet.</p>}</>
  return <div className="ban-board"><section aria-labelledby="ban-us"><h3 id="ban-us">Best for your team</h3><ul className="rows bans-list">{us}</ul></section><section aria-labelledby="ban-now"><h3 id="ban-now">Strong this patch</h3><ul className="rows bans-list">{now}</ul></section>
    {strips.length > 0 && <div className="strips">{strips}{credit}</div>}<section className="wide" aria-labelledby="ban-each"><h3 id="ban-each">For your champions</h3>{each.length ? <ul className="each">{each}</ul> : none}</section></div>
}

function Checks({ sheet, steps, foes, ...rest }: Shared & { steps: Step[] | null; foes: Foes; sheet: ReactNode }) {
  const { tools } = rest, [show, setShow] = useState(tools.advisor ? 'checks' : 'sheet')
  return <><Choice label="Show" value={show} options={[['checks', 'Checks'], ['parts', 'Roles'], ['steps', 'Pick by pick'], ['sheet', 'Game sheet']]} onChange={setShow} />
    {show === 'sheet' ? sheet : !tools.advisor ? <Waiting /> : show === 'checks' ? <CheckList {...rest} /> : show === 'steps' ? <PickByPick {...{ tools, steps }} /> : steps?.length && !steps.at(-1)!.noData ? <Breakdown {...{ tools, steps, foes }} /> : <p>Each role's share of the win chance shows here.</p>}</>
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
