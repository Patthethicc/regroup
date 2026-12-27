import { useState } from 'react'
import { api, type Group, type Member, type Position, type Team } from './api.ts'
import { ART, Dialog, Problem, useAction } from './bits.tsx'

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support'] as const
const POSITION_NAMES: Record<Position, string> = { top: 'Top', jungle: 'Jungle', mid: 'Mid', bot: 'Bot', support: 'Support' }
const CHOSEN = 'team'

type Open = { name: 'new' } | { name: 'edit' } | { name: 'place'; position: Position }

/** One team at a time: five people standing where they play. Coaches and owners press a place to change it. */
export function Teams({ group, members, teams, onChanged, onLineups }: { group: Group; members: Member[]; teams: Team[]; onChanged: () => Promise<void>; onLineups: () => void }) {
  const [chosen, setChosen] = useState(() => localStorage.getItem(CHOSEN))
  const [open, setOpen] = useState<Open | null>(null)
  const canEdit = group.role === 'owner' || group.role === 'coach'
  const team = teams.find((t) => t.id === chosen) ?? teams[0]
  const choose = (id: string) => { localStorage.setItem(CHOSEN, id); setChosen(id) }
  const close = () => setOpen(null)
  const saved = async () => { await onChanged(); close() }

  const placed = team ? Object.values(team.places) : []
  const spare = members.filter((m) => !placed.includes(m.id))

  return <>
    {teams.length === 0 && <p>{canEdit ? 'Make a team, then pick five people from this group for it.' : 'No teams yet. A coach or the owner can make one.'}</p>}
    <div className="pick">
      {teams.length > 1 && team && <select aria-label="Team" value={team.id} onChange={(e) => choose(e.target.value)}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
      {teams.length === 1 && <h2>{team!.name}</h2>}
      {canEdit && team && <button className="quiet" onClick={() => setOpen({ name: 'edit' })}>Edit team</button>}
      {canEdit && <button className={team ? 'quiet' : 'main'} onClick={() => setOpen({ name: 'new' })}>New team</button>}
    </div>
    {team && <>
      <div className="map"><img src={ART.map} alt="" width={512} height={512} />
        <ol aria-label={`${team.name}, by position`}>{POSITIONS.map((position) => {
          const who = members.find((m) => m.id === team.places[position])
          const text = <><span className="lane">{POSITION_NAMES[position]}</span> <span className="who">{who?.name ?? (canEdit ? 'Pick' : 'Open')}</span></>
          return <li key={position} className={`at-${position}${who ? '' : ' open'}`}>{canEdit
            ? <button onClick={() => setOpen({ name: 'place', position })}>{text}</button> : <div>{text}</div>}</li>
        })}</ol>
      </div>
      <p className="spare"><b>Not in this team:</b> {spare.length ? spare.map((m) => m.name).join(', ') : 'nobody'}. <button className="text" onClick={onLineups}>Try other lineups</button></p>
    </>}
    {!team && <button onClick={onLineups}>Try lineups</button>}
    {open?.name === 'place' && team && <PlaceForm group={group} team={team} members={members} position={open.position} onClose={close} onSaved={saved} />}
    {open?.name === 'new' && <TeamForm group={group} onClose={close} onSaved={async (t) => { if (t) choose(t.id); await saved() }} />}
    {open?.name === 'edit' && team && <TeamForm group={group} team={team} onClose={close} onSaved={saved} />}
  </>
}

function PlaceForm({ group, team, members, position, onClose, onSaved }: {
  group: Group; team: Team; members: Member[]; position: Position; onClose: () => void; onSaved: () => Promise<void>
}) {
  const now = team.places[position] ?? ''
  const [who, setWho] = useState(now)
  const save = useAction(async () => { await api.fillPlace(group.id, team.id, position, who || null); await onSaved() })
  const from = POSITIONS.find((p) => p !== position && team.places[p] === who && who)
  const other = members.find((m) => m.id === now), chosen = members.find((m) => m.id === who)
  const missing = members.filter((m) => !m.riot_id)
  return <Dialog title={`${POSITION_NAMES[position]} in ${team.name}`} onClose={onClose}>{(close) =>
    <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      {save.problem && <Problem>{save.problem}</Problem>}
      <label htmlFor="who">Player</label>
      <select id="who" autoFocus value={who} onChange={(e) => setWho(e.target.value)}>
        <option value="">Nobody</option>
        {members.map((m) => <option key={m.id} value={m.id} disabled={!m.riot_id}>{m.name} {m.riot_id ? `(${m.riot_id})` : '(no Riot ID yet)'}</option>)}
      </select>
      <p className="soft" role="status">{from && chosen && (other ? `${chosen.name} and ${other.name} will swap places.` : `${chosen.name} moves here from ${POSITION_NAMES[from]}.`)}</p>
      {missing.length > 0 && <p className="soft">To be picked, {missing.map((m) => m.you ? 'you' : m.name).join(', ')} must first add a Riot ID under People.</p>}
      <div className="actions"><button className="main" disabled={save.busy}>Save</button><button type="button" onClick={close}>Cancel</button></div>
    </form>}</Dialog>
}

function TeamForm({ group, team, onClose, onSaved }: { group: Group; team?: Team; onClose: () => void; onSaved: (made?: Team) => Promise<void> }) {
  const [name, setName] = useState(team?.name ?? '')
  const [sure, setSure] = useState(false)
  const save = useAction(async () => { await onSaved(team ? await api.renameTeam(group.id, team.id, name) : await api.createTeam(group.id, name)) })
  const remove = useAction(async () => { await api.removeTeam(group.id, team!.id); await onSaved() })
  const busy = save.busy || remove.busy, problem = save.problem ?? remove.problem
  return <Dialog title={team ? `Edit ${team.name}` : 'New team'} onClose={onClose}>{(close) =>
    <form onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      {problem && <Problem>{problem}</Problem>}
      <label htmlFor="team-name">Team name</label>
      <input id="team-name" required maxLength={30} autoComplete="off" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      <div className="actions"><button className="main" disabled={busy}>{team ? 'Save' : 'Create team'}</button><button type="button" onClick={close}>Cancel</button>
        {team && <button type="button" className="danger" disabled={busy} onClick={() => sure ? void remove.run() : setSure(true)}>{sure ? `Yes, delete ${team.name}` : 'Delete team'}</button>}</div>
    </form>}</Dialog>
}
