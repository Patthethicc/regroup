import { useEffect, useRef, useState } from 'react'
import { SEAT_NAMES, ROLES, type Board, type Tools } from './board.ts'
import { Dialog, Face, Problem } from './bits.tsx'
import { applyShot, readShot, toggled, type Shot as Read, type ShotIcon } from './shot.ts'

const KINDS = ['picks', 'bans'] as const, TEAMS = ['ours', 'theirs'] as const
type Stage = { at: 'open' | 'none' } | { at: 'broken'; why: string } | { at: 'reading'; done: number } | { at: 'read'; shot: Read }
const pictureIn = (d: DataTransfer | null) => [...(d?.files ?? [])].find((f) => f.type.startsWith('image/')) ?? null

/** Paste, drop or choose a picture of champion select, look it over, then accept. The board stays as it is until then. */
export default function Shot({ board, tools, patch, onClose, onAccept }: { board: Board; tools: Tools; patch: string; onClose: () => void; onAccept: (b: Board) => void }) {
  const [stage, setStage] = useState<Stage>({ at: 'open' })
  const file = useRef<HTMLInputElement>(null), turn = useRef(0)
  const banning = !Object.keys(board.ours).length && !board.theirs.some(Boolean)
  const read = async (f: Blob) => {
    const mine = ++turn.current, here = () => mine === turn.current
    setStage({ at: 'reading', done: 0 })
    try {
      const shot = await readShot(f, patch, tools.ids, (done) => here() && setStage({ at: 'reading', done }), banning)
      if (here()) setStage(shot ? { at: 'read', shot } : { at: 'none' })
    } catch (e) { if (here()) setStage({ at: 'broken', why: (e as Error).message }) }
  }
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = pictureIn(e.clipboardData); if (f) { e.preventDefault(); void read(f) } }
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    const drop = (e: DragEvent) => { if (!e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); const f = pictureIn(e.dataTransfer); if (f) void read(f) }
    addEventListener('paste', paste); addEventListener('dragover', over); addEventListener('drop', drop)
    return () => { turn.current++; removeEventListener('paste', paste); removeEventListener('dragover', over); removeEventListener('drop', drop) }
  }, [])
  const shot = stage.at === 'read' ? stage.shot : null, after = shot && applyShot(board, shot, tools)
  const change = (s: Read) => setStage({ at: 'read', shot: s })
  const turned = (x: Read['bans']) => x && { ours: x.theirs, theirs: x.ours }
  const all = shot ? KINDS.flatMap((k) => TEAMS.flatMap((t) => (shot[k]?.[t] ?? []).map((b, i) => ({ k, t, i, b })))) : []
  const unsure = all.filter(({ b }) => !b.id && !b.empty), named = all.filter(({ b }) => b.id).length
  const seat = (c: string) => ROLES.find((r) => after?.ours[r] === c)
  const set = (k: 'picks' | 'bans', t: 'ours' | 'theirs', i: number, b: ShotIcon) => shot && change({ ...shot, [k]: { ...shot[k]!, [t]: shot[k]![t].with(i, b) } })
  const icon = (k: 'picks' | 'bans', t: 'ours' | 'theirs', b: ShotIcon, i: number) => <li key={i}><span>{b.id ? <Face patch={patch} champion={b.id} name="" theirs={t === 'theirs'} now /> : null}{!b.empty && <img src={b.crop} alt="" title="From your picture" />}</span>
    <b>{b.id ? tools.name(b.id) : b.was ? 'Removed' : b.empty ? (k === 'bans' ? 'No ban' : 'Open') : 'Not sure'}</b>{k === 'picks' && t === 'ours' && b.id && seat(b.id) && <span className="soft">{SEAT_NAMES[seat(b.id)!]}</span>}
    {(b.was || !b.empty) && <button onClick={() => set(k, t, i, toggled(b))}>{b.was ? 'Put back' : 'Remove'}<span className="hidden"> {t === 'ours' ? 'your' : 'their'} {k === 'bans' ? 'ban' : 'pick'} {i + 1}{(b.id ?? b.was?.id) && `, ${tools.name((b.id ?? b.was!.id)!)}`}</span></button>}</li>
  return <Dialog title={shot ? 'Is this right?' : 'Read a screenshot'} onClose={onClose}>{(close) => <div className={shot ? 'shot-in' : ''}>
    {stage.at === 'broken' && <Problem>{stage.why}</Problem>}
    {stage.at === 'none' && <Problem>No champions found. Use a picture of the whole League window.</Problem>}
    {stage.at === 'reading' ? <><p role="status">Reading the picture…</p><progress max={1} value={stage.done} aria-label="Reading the picture" /></>
      : !shot && <p>Take a picture of champion select with Windows + Shift + S, then paste it here with Ctrl + V. The picture stays in your browser.</p>}
    {shot && <><p role="status">{named} champions read{unsure.length ? `, ${unsure.length} to check` : ''}. Your board changes when you accept.</p>
      {TEAMS.map((t) => <section key={t} aria-label={t === 'ours' ? 'Your team' : 'Their team'}><b>{t === 'ours' ? 'Your team' : 'Their team'}</b>{KINDS.map((k) => shot[k]?.[t].length ? <ul key={k} className="shot" aria-label={k}>{shot[k]![t].map((b, i) => icon(k, t, b, i))}</ul> : null)}</section>)}
      {unsure.slice(0, 3).map(({ k, t, i, b }) => <div key={k + t + i} className="guess" role="group" aria-label="Which champion is this?"><img src={b.crop} width={40} height={40} alt={`${t === 'ours' ? 'Your' : 'Their'} ${k === 'bans' ? 'ban' : 'pick'} ${i + 1}`} /><span className="soft">is</span>{b.options.slice(0, 4).map((o) => <button key={o} onClick={() => set(k, t, i, { ...b, id: o })}><Face patch={patch} champion={o} name={tools.name(o)} now /></button>)}</div>)}</>}
    <div className="actions">{shot && <><button className="main" onClick={() => { onAccept(after!); close() }}>Accept</button><button onClick={() => change({ bans: turned(shot.bans), picks: turned(shot.picks) })}>Swap teams</button><button onClick={() => change({ bans: shot.picks, picks: shot.bans })}>Swap picks and bans</button></>}
      <button className={shot ? '' : 'main'} disabled={stage.at === 'reading'} onClick={() => file.current?.click()}>{shot ? 'Other picture' : 'Choose a picture'}</button><button onClick={close}>Close</button></div>
    <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
  </div>}</Dialog>
}
