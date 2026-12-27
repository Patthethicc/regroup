import { useEffect, useState } from 'react'
import { api, type Group, type Note, type Review } from './api.ts'
import { Problem, useAction } from './bits.tsx'
import { ShareForm } from './Share.tsx'
import { poster, savePicture } from './poster.ts'

/** What coaches wrote about this game, and ways to take the review elsewhere. */
export function Notes({ group, data, minute, onMinute, onPaper }: { group: Group; data: Review; minute: number; onMinute: (m: number) => void; onPaper: () => void }) {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [text, setText] = useState('')
  const [sharing, setSharing] = useState(false)
  const [timed, setTimed] = useState(false)
  const load = useAction(async () => setNotes(await api.notes(group.id, data.id)))
  const add = useAction(async () => { await api.addNote(group.id, data.id, text, timed ? minute : null); setText(''); setNotes(await api.notes(group.id, data.id)) })
  const remove = useAction(async (note: string) => { await api.removeNote(group.id, data.id, note); setNotes(await api.notes(group.id, data.id)) })
  const picture = useAction(async () => savePicture(await poster(data, group.name), `${data.id}.png`))
  useEffect(() => { void load.run() }, [])
  const problem = load.problem ?? add.problem ?? remove.problem ?? picture.problem
  const canWrite = group.role === 'owner' || group.role === 'coach'
  return <section data-part="notes" aria-labelledby="r-notes">
    <h2 id="r-notes">Notes</h2>
    {problem && <Problem>{problem}</Problem>}
    {notes?.length === 0 && <p>{canWrite ? 'No notes yet. Everyone in the group can read what you write here.' : 'No notes yet. Coaches can add them.'}</p>}
    <ul className="rows notes">{notes?.map((n) => <li key={n.id}><div>
      {n.minute !== null && <button className="text" onClick={() => onMinute(n.minute!)}>Minute {n.minute}<span className="hidden">, see it on the map</span></button>}
      <p>{n.text}</p><span className="soft">{n.author ?? 'Someone who left'}</span></div>
      {n.can_delete && <button disabled={remove.busy} onClick={() => remove.run(n.id)}>Delete<span className="hidden"> note: {n.text}</span></button>}</li>)}</ul>
    {canWrite && <form onSubmit={(e) => { e.preventDefault(); void add.run() }}>
      <label htmlFor="note">Add a note</label>
      <textarea id="note" required rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      <label className="tick"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} />Link it to minute {minute}, the one on the map</label>
      <button className="main" disabled={add.busy}>Save note</button></form>}
    <h2>Take it with you</h2>
    <div className="actions"><button onClick={onPaper}>PDF</button>{group.role !== 'viewer' && <button onClick={() => setSharing(true)}>Share a link</button>}<button disabled={picture.busy} onClick={() => picture.run()}>Picture</button></div>
    {sharing && <ShareForm group={group} game={data.id} onClose={() => setSharing(false)} />}
  </section>
}
