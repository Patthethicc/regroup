import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App.tsx'
import { empty } from './board.ts'
import { madeUpTables } from './draft.fixture.ts'
import { applyTheme } from './theme.ts'

type Answer = [status: number, body: unknown]
const FIVE = { id: '1', name: 'Five', role: 'owner' }
const KAI = { id: 'k', name: 'Kai', role: 'player', riot_id: 'Kai#SG2', riot_checked: true, you: false, joined: true }
const ANA = { ...KAI, id: 'a', name: 'Ana', role: 'owner', riot_id: 'Ana#SG2', you: true }, REN = { ...KAI, id: 'r', name: 'Ren', riot_id: null, riot_checked: false }
const MAIN = { id: 'm', name: 'Main', places: { mid: 'k', top: 'a' } }
const GAMES = { checking: false, checked_at: '2026-12-27T01:00:00Z', waiting: 0, confirmed: 5, needed: 4, streak: 0, best_streak: 2, riot_problem: null, games: [
  { id: 'SG2_1', won: false, played_at: '2026-12-26T12:00:00Z', minutes: 34, reviewed: true, patch: '16.24', kills: 14, deaths: 22, star: 'Ornn', players: [
    { position: 'top', champion: 'Ornn', member: 'Kai' }, { position: 'jungle', champion: 'FiddleSticks', member: null }] }] }
let answers: Record<string, Answer>
let sent: { path: string; body: unknown; method?: string }[]

// jsdom has no showModal or close. The browser run checks the real one.
HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
HTMLDialogElement.prototype.close ??= function () { this.open = false; this.dispatchEvent(new Event('close')) }

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
  sent = []
  answers = {
    '/api/me': [200, { name: 'Ana' }],
    '/api/groups': [200, [FIVE]],
    '/api/groups/1/members': [200, [ANA, KAI, REN]],
    '/api/groups/1/teams': [200, [MAIN]],
    '/api/groups/1/games': [200, GAMES],
    '/api/groups/1/players': [200, [{ id: 'k', name: 'Kai', position: 'top', champion: 'Ornn', games: 6, wins: 4 }]],
    '/api/groups/1/recaps': [200, { on: false, channel: null, problem: null }],
    '/api/auth/options': [200, { discord: true, development: false }],
  }
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (init) sent.push({ path, body: JSON.parse(init.body as string) })
    const [status, body] = answers[init ? `${init.method} ${path}` : path] ?? [404, { detail: 'Not found' }]
    return new Response(status === 204 ? null : JSON.stringify(body), { status })
  })
})
afterEach(cleanup)
const signedOut = () => { answers['/api/me'] = answers['/api/groups'] = [401, { detail: 'Sign in first' }] }

test('signed out: offers Discord and hides development sign-in', async () => {
  signedOut()
  render(<App />)
  const link = await screen.findByRole('link', { name: 'Sign in with Discord' })
  expect(link.getAttribute('href')).toBe('/api/auth/discord/login')
  expect(screen.queryByText('Development sign-in')).toBeNull()
})

test('says why a stranger was turned away', async () => {
  signedOut()
  history.replaceState(null, '', '/?problem=not-invited')
  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toContain('You need an invite')
  expect(location.search).toBe('')
})

test('an invite link survives sign-in', async () => {
  signedOut()
  history.replaceState(null, '', '/invite/abc-1')
  render(<App />)
  const link = await screen.findByRole('link', { name: 'Sign in with Discord' })
  expect(link.getAttribute('href')).toBe('/api/auth/discord/login?invite=abc-1')
})

test('joining through an invite opens that group', async () => {
  history.replaceState(null, '', '/invite/abc')
  answers['POST /api/invites/abc/accept'] = [200, { id: '2', name: 'Second', role: 'player' }]
  answers['/api/groups/2/games'] = [200, GAMES]
  answers['/api/groups/2/teams'] = [200, []]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Join the group' }))
  expect(await screen.findByRole('heading', { name: 'Second' })).toBeTruthy()
  expect(location.pathname).toBe('/')
})

test('switching groups shows the other one and is remembered', async () => {
  answers['/api/groups'] = [200, [FIVE, { id: '2', name: 'Second', role: 'viewer' }]]
  answers['/api/groups/2/members'] = [200, [{ ...KAI, name: 'Ben' }]]
  answers['/api/groups/2/games'] = [200, GAMES]
  answers['/api/groups/2/teams'] = [200, []]
  render(<App />)
  await userEvent.selectOptions(await screen.findByLabelText('Group'), 'Second')
  expect(await screen.findByText('Ben')).toBeTruthy()
  expect(screen.queryByText('Invite someone')).toBeNull()
  cleanup()
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Second' })).toBeTruthy()
})

test('an owner makes an invite link', async () => {
  answers['POST /api/groups/1/invites'] = [201, { url: 'https://x/invite/t', expires_at: '2026-12-30T00:00:00Z' }]
  render(<App />)
  await userEvent.selectOptions(await screen.findByLabelText('They join as'), 'Coach')
  await userEvent.click(screen.getByRole('button', { name: 'Create invite link' }))
  expect((await screen.findByLabelText<HTMLInputElement>('Invite link')).value).toBe('https://x/invite/t')
  expect(sent).toEqual([{ path: '/api/groups/1/invites', body: { role: 'coach' } }])
})

test('a broken connection can be retried', async () => {
  const working = answers['/api/me']!
  answers['/api/me'] = [500, null]
  render(<App />)
  await screen.findByRole('alert')
  answers['/api/me'] = working
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { name: 'Five' })).toBeTruthy()
})

test('starts dark, and remembers a switch to light', async () => {
  const theme = () => document.documentElement.dataset.theme
  applyTheme()
  render(<App />)
  expect(theme()).toBe('dark')
  await screen.findByRole('heading', { name: 'Five' })
  await userEvent.click(await screen.findByRole('button', { name: 'Use light mode' }))
  expect(theme()).toBe('light')
  applyTheme()
  expect(theme()).toBe('light')
  expect(screen.getByRole('button', { name: 'Use dark mode' })).toBeTruthy()
})

test('picking somebody already in the team says they swap', async () => {
  answers['PUT /api/groups/1/teams/m/places/mid'] = [204, null]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Mid Kai' }))
  const list = screen.getByLabelText('Player')
  expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Ren (no Riot ID yet)' }).disabled).toBe(true)
  await userEvent.selectOptions(list, 'Ana (Ana#SG2)')
  expect(screen.getByText('Ana and Kai will swap places.')).toBeTruthy()
  answers['/api/groups/1/teams'] = [200, [{ ...MAIN, places: { mid: 'a', top: 'k' } }]]
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('button', { name: 'Mid Ana' })).toBeTruthy()
  expect(sent).toEqual([{ path: '/api/groups/1/teams/m/places/mid', body: { member_id: 'a' } }])
})

test('says who is not in the team', async () => {
  render(<App />)
  expect((await screen.findByText('Not in this team:')).parentElement?.textContent).toContain('Ren')
})

test('a new team is shown straight away', async () => {
  answers['POST /api/groups/1/teams'] = [201, { id: 'n', name: 'Second five', places: {} }]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'New team' }))
  await userEvent.type(screen.getByLabelText('Team name'), 'Second five')
  answers['/api/groups/1/teams'] = [200, [MAIN, { id: 'n', name: 'Second five', places: {} }]]
  await userEvent.click(screen.getByRole('button', { name: 'Create team' }))
  await vi.waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>('Team').value).toBe('n'))
})

test('deleting a team asks first', async () => {
  answers['DELETE /api/groups/1/teams/m'] = [204, null]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Edit team' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete team' }))
  expect(sent).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Main' }))
  await vi.waitFor(() => expect(sent[0]?.path).toBe('/api/groups/1/teams/m'))
})

test('without a Riot ID, the page asks for it', async () => {
  answers['/api/groups/1/members'] = [200, [{ ...ANA, riot_id: null, riot_checked: false }]]
  answers['PUT /api/me/riot-id'] = [422, { detail: "Riot doesn't know that Riot ID." }]
  render(<App />)
  await userEvent.click((await screen.findAllByRole('button', { name: 'Add Riot ID' }))[0]!)
  await userEvent.type(screen.getByLabelText('Riot ID'), 'Ana#SG2')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect((await screen.findByRole('alert')).textContent).toContain("doesn't know")
  expect(sent).toEqual([{ path: '/api/me/riot-id', body: { riot_id: 'Ana#SG2' } }])
})

test('players can look but not edit', async () => {
  answers['/api/groups'] = [200, [{ ...FIVE, role: 'player' }]]
  render(<App />)
  expect(await screen.findByRole('list', { name: 'Main, by position' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Mid|New team|Edit team/ })).toBeNull()
})

test('a big group is shown six at a time, you first', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ ...KAI, id: `${i}`, name: `P${i}` }))
  answers['/api/groups/1/members'] = [200, [...many, ANA]]
  render(<App />)
  const people = () => screen.getByRole('region', { name: /People/ }).querySelectorAll('li b')
  await screen.findByRole('button', { name: 'Next' })
  expect([...people()].map((x) => x.textContent)).toEqual(['Ana', 'P0', 'P1', 'P2', 'P3', 'P4'])
  await userEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect([...people()].map((x) => x.textContent)).toEqual(['P5', 'P6'])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled).toBe(true)
})

test('shows a game, and never guesses who a stranger was', async () => {
  render(<App />)
  const games = await screen.findByRole('region', { name: 'Flex games' })
  expect(games.textContent).toContain('Lost 14 to 22')
  expect(screen.getByAltText('Ornn').parentElement?.textContent).toBe('Kai')
  expect(screen.getByAltText('FiddleSticks').parentElement?.textContent).toBe('Other')
  expect(screen.getByAltText<HTMLImageElement>('FiddleSticks').src).toBe('https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/Fiddlesticks.png')
})

test('checking for games says so', async () => {
  answers['POST /api/groups/1/games/check'] = [202, null]
  render(<App />)
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Check now' })
  answers['/api/groups/1/games'] = [200, { ...GAMES, checking: true }]
  await userEvent.click(button)
  expect(await screen.findByText('Looking for games…')).toBeTruthy()
  expect(button.disabled).toBe(true)
})

test('says what is missing when too few Riot IDs are confirmed', async () => {
  answers['/api/groups/1/games'] = [200, { ...GAMES, confirmed: 2, games: [] }]
  render(<App />)
  expect(await screen.findByText(/once 4 people here have a Riot ID/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull()
})

const PLAYER = { position: 'top', champion: 'Ornn', champion_name: 'Ornn', member: 'Kai', kills: 1, deaths: 5, assists: 2, gold15: -300, good: [], work: [{ title: 'Farm more in lane', text: '81 CS at 15.', tip: 'Push the wave in.' }], stats: [{ label: 'CS at 15', you: '81', pro: '138', usual: '111', shade: -1 }], tilt: null }
const at = (n: number) => Array(20).fill(n)
const REVIEW = { id: 'SG2_1', played_at: '2026-12-26T12:00:00Z', patch: '16.24', won: false, headline: 'Lost from 73%', seconds: 185, score: [{ label: 'Kills', us: 14, them: 22 }], habits: [], firsts: [], swap: 'Never.',
  chance: [50, 60, 73, 0], watch: 1, swings: [{ at: 30, good: true, title: 'Took dragon', story: 'You took dragon.', pro: '', before: 50, after: 73, from: 0, to: 2, snap: 1, last: false }, { at: 130, good: false, title: 'Lost Baron', story: 'Ornn died at 2:00.', pro: '', before: 73, after: 0, from: 2, to: 3, snap: 2, last: false }],
  players: [PLAYER, { ...PLAYER, position: 'jungle', champion: 'Vi', champion_name: 'Vi', member: null, work: [] }], opponents: [], replay: { at: [at(100), at(200), at(300), at(400)], kills: [[115, 5, 0, 300, 300]], took: [] } }

const NOTES = [{ id: 'n1', text: 'Ward before Baron', minute: 3, author: 'Ana', created_at: '2026-12-26T12:00:00Z', can_delete: false }]
test('a game opens its review, and back returns to the games', async () => {
  answers['/api/groups/1/games/SG2_1'] = [200, REVIEW]
  answers['/api/groups/1/games/SG2_1/notes'] = [200, NOTES]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Review: lost/ }))
  expect(await screen.findByRole('heading', { name: 'Lost from 73%' })).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Watch this first' }).textContent).toContain('2:10')
  expect(screen.getByRole('list', { name: 'Positions at minute 2' })).toBeTruthy()
  expect(screen.getByLabelText('Ornn died at 1:55')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Play it: Took dragon at 0:30' }))
  expect(screen.getByRole('list', { name: 'Positions at minute 0' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Play' }))
  expect(await screen.findByRole('list', { name: 'Positions at minute 1' }, { timeout: 2000 })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Pause' }))
  await userEvent.click(screen.getByRole('button', { name: 'All games' }))
  expect(await screen.findByRole('region', { name: 'Flex games' })).toBeTruthy()
})

test('advice is for people in the group only', async () => {
  answers['/api/groups/1/games/SG2_1'] = [200, REVIEW]
  answers['/api/groups/1/games/SG2_1/notes'] = [200, NOTES]
  location.hash = 'SG2_1'
  render(<App />)
  expect(await screen.findByText('Farm more in lane')).toBeTruthy()
  await userEvent.click(screen.getAllByRole('button', { name: /Other\s*Vi/ })[0]!)
  expect(screen.getByText('There is no advice for people outside the group.')).toBeTruthy()
})

test('trends say how many games are missing', async () => {
  answers['/api/groups/1/trends'] = [200, { games: 4, wins: 1, needed: 10, last: [] }]
  render(<App />)
  await userEvent.click(await screen.findByRole('link', { name: 'Trends' }))
  expect(await screen.findByText('This needs 10 games. You have 4 so far.')).toBeTruthy()
})

test('says when Riot refuses the key', async () => {
  answers['/api/groups/1/games'] = [200, { ...GAMES, riot_problem: 'refused' }]
  render(<App />)
  expect(await screen.findByText(/Riot refused the key/)).toBeTruthy()
})

test('adds several friends, and keeps the ones that failed', async () => {
  let calls = 0
  Object.defineProperty(answers, 'POST /api/groups/1/members', { get: () => ++calls === 2 ? [422, { detail: "Riot doesn't know that Riot ID." }] : [201, null] })
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Add by Riot ID' }))
  const box = screen.getByLabelText<HTMLTextAreaElement>('Riot IDs, one on each line')
  await userEvent.type(box, 'two word#tag\nWrong#one\nBirch#1234')
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Wrong#one: Riot doesn')
  expect(box.value).toBe('Wrong#one\nBirch#1234')
  expect(sent.map((x) => x.body)).toEqual([{ riot_id: 'two word#tag' }, { riot_id: 'Wrong#one' }])
})

test('a note takes you to its minute, and a new one can be tied to the map', async () => {
  answers['/api/groups/1/games/SG2_1'] = [200, REVIEW]
  answers['/api/groups/1/games/SG2_1/notes'] = [200, NOTES]
  answers['POST /api/groups/1/games/SG2_1/notes'] = [201, NOTES[0]]
  location.hash = 'SG2_1'
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Minute 3/ }))
  expect(screen.getByRole('list', { name: 'Positions at minute 3' })).toBeTruthy()
  await userEvent.type(screen.getByLabelText('Add a note'), 'Look here')
  await userEvent.click(screen.getByRole('checkbox', { name: /minute 3/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Save note' }))
  expect(sent.at(-1)?.body).toEqual({ text: 'Look here', minute: 3 })
})

const DRAFTS = { collected: 812, needed: 3000, tables: null, players: { a: [{ champion: 'Garen', role: 'top', games: 9, wins: 5, last: '2026-12-01' }] }, drafts: [] }
const BANS = ['Zed', 'Yone', 'Ashe', 'Jinx', 'Leona']
/** All ten bans are in, unless `left` of theirs are missing. */
const banned = (left = 0) => localStorage.setItem('draft:1', JSON.stringify({ ...empty(), players: { top: 'a', mid: 'k' }, bans: { ours: BANS, theirs: BANS.map((c, i) => (i < 5 - left ? c : null)) } }))
test('the draft board works before there are numbers, and says how many games are in', async () => {
  answers['/api/groups/1/drafts'] = [200, DRAFTS]
  answers['POST /api/groups/1/drafts'] = [201, {}]
  banned()
  render(<App />)
  await userEvent.click(await screen.findByRole('link', { name: 'Draft' }))
  expect((await screen.findByText(/Reading ranked games/)).textContent).toContain('812 of 3,000')
  await userEvent.click(screen.getByRole('button', { name: /^Top\s*Ana/ }))
  await userEvent.type(screen.getByLabelText('Champion'), 'ksan{Enter}')
  expect(await screen.findByRole('button', { name: /K'Sante\s*Top/ })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(screen.queryByRole('button', { name: /K'Sante\s*Top/ })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /^Enemy 1/ }))
  await userEvent.type(screen.getByLabelText('Champion'), 'jax{Enter}')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await userEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!)
  expect(sent.at(-1)).toMatchObject({ path: '/api/groups/1/drafts', body: { name: 'Draft into Jax', board: { players: { top: 'a', mid: 'k' }, theirs: [{ champion: 'Jax', role: null }, null, null, null, null] } } })
})

const CHINA = { day: '2026-12-26', patch: '16.24', rows: [{ champion: 'Shen', role: 'top', win: 53.4, picked: 6.2, banned: 4 }, { champion: 'Fiora', role: 'top', win: 51, picked: 3, banned: 44 }], lanes: { 'Garen|top': { good: [['Jax', 55.6]], bad: [] } } }
test('the live draft goes from bans to side to picks, and answers what they pick', async () => {
  answers['/api/groups/1/drafts'] = [200, { ...DRAFTS, collected: 5000, tables: madeUpTables({ Shen: 0.55 }, { 'Garen Jax': 0.62 }), china: CHINA }]
  banned(1)
  history.replaceState(null, '', '/#draft')
  render(<App />)
  expect((await screen.findByText('Their ban')).textContent).toBe('Their ban 5 of 5')
  await userEvent.type(screen.getByLabelText('What did they ban?'), 'ahri{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: /^Red side/ })) // so they pick first
  expect(screen.getByText('Their turn').textContent).toBe('Their turn pick 1 of 10')
  await userEvent.type(screen.getByLabelText('What did they pick?'), 'jax{Enter}')
  expect(screen.getByText('Your turn').textContent).toBe('Your turn pick 2 of 10')
  expect(await screen.findByText(/to win/, {}, { timeout: 4000 })).toBeTruthy()
  await userEvent.click(await screen.findByRole('button', { name: /Top\s*Ana/, pressed: true }))
  const plays = within(await screen.findByRole('region', { name: 'What Ana plays' })), garen = await plays.findByRole('button', { name: /^Garen/ }, { timeout: 4000 })
  expect(garen.textContent).toContain('Wins 56% into Jax in China.')
  expect(garen.textContent).toMatch(/\+\d\.\d into them/)
  await userEvent.click(plays.getByRole('button', { name: /^Why\s*Garen/ }))
  expect(screen.getByText(/Ana won 5 of 9/)).toBeTruthy()
  await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!)
  await userEvent.click(screen.getByRole('button', { name: 'China' }))
  expect((await screen.findAllByRole('button', { name: /^Shen/ }, { timeout: 4000 })).map((b) => b.textContent).join()).toContain('Wins 53.4% there, in 6% of games.')
  await userEvent.click(within(screen.getByRole('region', { name: 'What Ana plays' })).getByRole('button', { name: /^Garen/ }))
  expect(await screen.findByRole('button', { name: /^Garen\s*Top, Ana/ })).toBeTruthy()
  expect(screen.getByText('Your turn').textContent).toBe('Your turn pick 3 of 10') // red picks twice in a row
}, 20000)

test('bans can come from the super server, and can be skipped', async () => {
  answers['/api/groups/1/drafts'] = [200, { ...DRAFTS, collected: 5000, tables: madeUpTables(), china: CHINA }]
  history.replaceState(null, '', '/#draft')
  render(<App />)
  await userEvent.selectOptions(await screen.findByLabelText('Top'), 'Kai') // who's playing comes first
  await userEvent.click(screen.getByRole('button', { name: 'Start with bans' }))
  expect(screen.getByRole('button', { name: /^Top\s*Kai/ })).toBeTruthy()
  expect((await screen.findByText('Your ban')).textContent).toBe('Your ban 1 of 5')
  await userEvent.click(within(screen.getByRole('region', { name: 'The super server bans most' })).getByRole('button', { name: /Fiora/ }))
  expect(screen.getByRole('button', { name: 'Your ban 1: Fiora' })).toBeTruthy()
  expect(screen.getByText('Your ban').textContent).toBe('Your ban 2 of 5')
  await userEvent.click(screen.getByRole('button', { name: 'Go to picks' }))
  await userEvent.click(await screen.findByRole('button', { name: /^Blue side/ }))
  expect(screen.getByText('Your turn').textContent).toBe('Your turn pick 1 of 10')
})

test('the draft page says whether games are arriving', async () => {
  answers['/api/groups/1/drafts'] = [200, DRAFTS]
  const region = { region: 'KR', games: 500, wanted: 12500, last_hour: 90, last_read: new Date().toISOString() }
  answers['/api/collecting'] = [200, { state: 'reading', games: 500, wanted: 50000, last_hour: 90, last_read: region.last_read, regions: [region], china: '2026-12-26' }]
  history.replaceState(null, '', '/#draft')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /Collecting games now\s*90 in the last hour/ }))
  expect(screen.getByRole('row', { name: /Korea 500 \+90/ })).toBeTruthy()
  expect(screen.getByText(/numbers from 26 December|numbers from December 26/)).toBeTruthy()
})

const five = (games: number) => ({ people: ['a', 'k'], games, wins: 6, verdict: null })
const LINEUPS = { patch: '16.24', games: 20, wins: 11, needed: 8, needed_trio: 12, pairs: [five(9)], trios: [], fives: [], roles: [{ people: ['a', 'k'], seats: [0, 2], games: 9, wins: 6, kills: 40, close: 21, gold: -300, others: null }],
  seats: [{ person: 'a', seat: 0, games: 12, wins: 7, champions: [{ champion: 'Ornn', champion_name: 'Ornn', games: 12, wins: 7 }] }] }
test('lineups: seat someone, and see what a pair does together', async () => {
  answers['/api/groups/1/lineups'] = [200, LINEUPS]
  answers['/api/groups/1/lineups/solo'] = [200, []]
  history.replaceState(null, '', '/#lineup')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Top/ }))
  await userEvent.click(screen.getByRole('button', { name: /^Ana.*won 7 of 12, mostly Ornn/ }))
  expect(screen.getByRole('button', { name: /^Top\s*Ana\s*won 7 of 12/ })).toBeTruthy()
  expect(screen.getByText(/No pair stands out from luck/)).toBeTruthy()
  await userEvent.click(screen.getAllByRole('button', { name: 'Everyone' })[0]!)
  await userEvent.click(screen.getByRole('button', { name: 'Ana and Kai' }))
  expect(screen.getByRole('row', { name: 'Kills they shared 40% No data' })).toBeTruthy()
  expect(screen.getByRole('row', { name: /Gold lead at 15, both lanes −300/ })).toBeTruthy()
})

const REPORT = { id: 'x', name: 'Owls', state: 'ready', problem: null, created_at: '2026-12-26T12:00:00Z', expires_at: '2027-01-09T12:00:00Z', can_delete: true, result: { together: 4, players: [
  { riot_id: 'Zed#AAA', seat: 0, games: 20, wins: 11, seats: [[0, 18], [1, 2]], champions: [['Ornn', 12, 7], ['Jax', 8, 4]], relies_on: ['Ornn'] }] } }
test('scouting needs a promise that they agreed to play', async () => {
  answers['/api/groups/1/scouting'] = [200, { patch: '16.24', most: 10, reports: [REPORT] }]
  answers['POST /api/groups/1/scouting'] = [201, { ...REPORT, id: 'y', state: 'waiting', result: null }]
  history.replaceState(null, '', '/#scouting')
  render(<App />)
  expect(await screen.findByText('relies on it')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'New report' }))
  await userEvent.type(screen.getByLabelText(/^Riot IDs/), 'Yan#BBB')
  await userEvent.click(screen.getByRole('button', { name: 'Look them up' }))
  expect(sent).toEqual([])
  await userEvent.click(screen.getByRole('checkbox', { name: /agreed to play us/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Look them up' }))
  expect(sent.at(-1)?.body).toEqual({ riot_ids: ['Yan#BBB'], clash: false, arranged: true })
})

const SHEET = [{ champion: 'Zed', name: 'Zed', tags: ['Assassin'], tips: ['Stay near your team.'], damage: [90, 5, 5], build: null, abilities: ['Passive', 'Q', 'W', 'E', 'R'].map((key) => ({ key, name: `${key} name`, text: `${key} text`, cooldown: key === 'Passive' ? null : '6' })) }]
const LIVE = { patch: '16.24', chat: true, champions: [['Ahri', 'Ahri'], ['Zed', 'Zed']] }
test('in game: finds your champions, shows facts and answers a question', async () => {
  answers['/api/groups/1/live'] = [200, LIVE]
  answers['POST /api/groups/1/live/find'] = [200, { ours: ['Ahri'], theirs: ['Zed'], me: 'Ahri' }]
  answers['POST /api/groups/1/live/sheet'] = [200, SHEET]
  answers['POST /api/groups/1/live/ask'] = [200, { answer: 'Keep your distance.' }]
  history.replaceState(null, '', '/#live')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: "I'm in a game" }))
  expect(await screen.findByText(/Q text/)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'R' }))
  expect(screen.getByText(/R text/)).toBeTruthy()
  await userEvent.type(screen.getByLabelText('Your question'), 'What now?{Enter}')
  expect(await screen.findByText('Keep your distance.')).toBeTruthy()
  expect(sent.at(-1)?.body).toEqual({ ours: ['Ahri'], theirs: ['Zed'], me: 'Ahri', question: 'What now?', before: [] })
})

test('in game: the chat reads five enemies before the first question', async () => {
  const theirs = ['Zed', 'Jax', 'Ornn', 'Jinx', 'Leona']
  answers['/api/groups/1/live'] = [200, LIVE]
  answers['POST /api/groups/1/live/find'] = [200, { ours: ['Ahri'], theirs, me: 'Ahri' }]
  answers['POST /api/groups/1/live/sheet'] = [200, SHEET]
  answers['POST /api/groups/1/live/ready'] = [202, null]
  history.replaceState(null, '', '/#live')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: "I'm in a game" }))
  await waitFor(() => expect(sent.map((s) => s.body)).toContainEqual({ ours: ['Ahri'], theirs, me: 'Ahri' }))
})

test('in game: without the chat the facts still work', async () => {
  answers['/api/groups/1/live'] = [200, { ...LIVE, chat: false }]
  answers['POST /api/groups/1/live/sheet'] = [200, SHEET]
  history.replaceState(null, '', '/#live')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Enemy 1' }))
  await userEvent.type(screen.getByLabelText('Champion'), 'zed{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Tips' }))
  expect(screen.getByText(/Stay near your team/)).toBeTruthy()
  expect(screen.getByText(/The chat isn't available/)).toBeTruthy()
})

test('a review can be shared, without names unless you choose them', async () => {
  answers['/api/groups/1/games/SG2_1'] = [200, REVIEW]
  answers['/api/groups/1/games/SG2_1/notes'] = [200, []]
  answers['/api/groups/1/shares'] = [200, []]
  answers['POST /api/groups/1/games/SG2_1/shares'] = [201, { id: 's', match_id: 'SG2_1', names: false, author: 'Ana', expires_at: '2027-01-03T00:00:00Z', can_delete: true, url: 'https://x.test/share/abc' }]
  location.hash = 'SG2_1'
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Share a link' }))
  await userEvent.click(screen.getByRole('button', { name: 'Create link' }))
  expect((await screen.findByLabelText<HTMLInputElement>('Link')).value).toBe('https://x.test/share/abc')
  expect(sent.at(-1)?.body).toEqual({ days: 7, names: false })
})

test('a shared link opens without signing in, and has no notes', async () => {
  signedOut()
  answers['/api/shared/abc'] = [200, REVIEW]
  history.replaceState(null, '', '/share/abc')
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Lost from 73%' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Notes' })).toBeNull()
  expect(screen.queryByText('Take it with you')).toBeNull()
})

test('owners can switch on recaps', async () => {
  answers['/api/groups/1/recaps'] = [200, { on: false, channel: null, problem: null }]
  answers['PUT /api/groups/1/recaps'] = [200, { on: true, channel: 'news', problem: null }]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Set up' }))
  await userEvent.type(screen.getByLabelText('Webhook URL'), 'https://discord.com/api/webhooks/1/a')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/On, through the webhook "news"/)).toBeTruthy()
})

const FACTS = { champion: 'Ahri', name: 'Ahri', tags: ['Mage'], abilities: [{ key: 'Passive', name: 'Theft', text: 'Heals.', cooldown: null }, { key: 'Q', name: 'Orb', text: 'Throws an orb.', cooldown: '7' }], tips: [], damage: null, build: null }
const lookUp = () => {
  history.replaceState(null, '', '/#champions')
  answers['/api/groups/1/champions'] = [200, { patch: '16.24', champions: [['Ahri', 'Ahri'], ['Zed', 'Zed']], plans: [] }]
  answers['/api/groups/1/champions/bans'] = [200, { ranked: [['Zed', 41.2]], ours: [], games: 3 }]
  answers['/api/groups/1/champions/Ahri'] = [200, { sheet: FACTS, builds: [{ seat: 2, games: 40, runes: [['Electrocute', 30]], items: [['Ludens', 20]] }], pros: [{ seat: 2, games: 60, wins: 33, runes: [['Aery', 50]], items: [['Lich Bane', 40]], by: [['Faker', 9]] }], played: { k: [{ champion: 'Ahri', role: 'mid', games: 4, wins: 3, last: '2026-12-20' }] }, against: { games: 2, wins: 1 } }]
}

test('a champion can be looked up and given a plan', async () => {
  lookUp()
  answers['PUT /api/groups/1/champions/Ahri/plans/2'] = [200, { champion: 'Ahri', seat: 2, text: 'Roam', author: 'Ana', changed_at: '2026-12-27T00:00:00Z' }]
  render(<App />)
  await userEvent.type(await screen.findByLabelText('Champion'), 'ah{Enter}')
  await screen.findByText('Orb')
  await userEvent.click(screen.getByRole('button', { name: 'Builds' }))
  expect(screen.getByText('in 75%')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Record' }))
  expect(screen.getByText('won 3 of 4')).toBeTruthy()
  expect(screen.getByText('Against it you won 1 of 2.')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Plan' }))
  await userEvent.type(screen.getByLabelText('How you want to play it'), 'Roam')
  await userEvent.click(screen.getByRole('button', { name: 'Save plan' }))
  await screen.findByText('Saved.')
  expect(sent).toEqual([{ path: '/api/groups/1/champions/Ahri/plans/2', body: { text: 'Roam' } }])
})

test('viewers read plans but cannot write them', async () => {
  lookUp()
  answers['/api/groups'] = [200, [{ ...FIVE, role: 'viewer' }]]
  render(<App />)
  await userEvent.type(await screen.findByLabelText('Champion'), 'ahri{Enter}')
  await screen.findByText('Orb')
  await userEvent.click(screen.getByRole('button', { name: 'Plan' }))
  expect(screen.getByText('No plan yet.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Save plan' })).toBeNull()
})

test('the account page adds an account and deletes only after a tick', async () => {
  history.replaceState(null, '', '/account')
  const me = { name: 'Ana', riot_id: 'Ana#SG2', riot_checked: true, accounts: [] }
  answers['/api/me'] = [200, me]
  answers['POST /api/me/accounts'] = [201, { ...me, accounts: [{ id: 'x', riot_id: 'Smurf#1', checked: true }] }]
  answers['DELETE /api/me'] = [204, null]
  render(<App />)
  await userEvent.type(await screen.findByLabelText('Another account of yours'), 'Smurf#1{Enter}')
  expect(await screen.findByRole('button', { name: /Remove\s*Smurf#1/ })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Download my data' }).getAttribute('href')).toBe('/api/me/export')
  await userEvent.click(screen.getByRole('button', { name: 'Delete my account' }))
  const end = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' })
  expect(end.disabled).toBe(true)
  await userEvent.click(screen.getByLabelText('Yes, delete my account'))
  await userEvent.click(end)
  expect(await screen.findByRole('link', { name: 'Sign in with Discord' })).toBeTruthy()
  expect(location.pathname).toBe('/')
})

test('anyone can read the privacy and method pages', async () => {
  signedOut()
  history.replaceState(null, '', '/privacy')
  render(<App />)
  expect(screen.getByRole('heading', { name: 'Privacy' })).toBeTruthy()
  cleanup()
  history.replaceState(null, '', '/how')
  render(<App />)
  expect(screen.getByRole('heading', { name: 'How it works' })).toBeTruthy()
})

test('people often on your side are offered when adding friends', async () => {
  answers['/api/groups/1/members/suggestions'] = [200, [{ riot_id: 'Lux#SEA', games: 7 }]]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Add by Riot ID' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Lux#SEA, 7 games' }))
  expect(screen.getByLabelText<HTMLTextAreaElement>('Riot IDs, one on each line').value).toBe('Lux#SEA')
})

const PLAYED = Array.from({ length: 6 }, (_, i) => ({ id: `SG2_${i}`, played_at: '2026-12-26T12:00:00Z', patch: '16.24', won: i < 4, reviewed: true, minutes: 30, position: 'top', champion: i ? 'Ornn' : 'Jax', champion_name: i ? 'Ornn' : 'Jax', kills: 2, deaths: 1, assists: 3, cs: 6 + i, part: 50 }))
const KAIS = { id: 'k', name: 'Kai', games: 6, wins: 4, average: [2, 1, 3], roles: [['top', 6, 4]], position: 'top', counted: 6, numbers: [{ label: 'CS a minute', all: '8.5', lately: null, ranked: '6.4' }],
  champions: [{ champion: 'Ornn', champion_name: 'Ornn', games: 5, wins: 3, average: [2, 1, 3], cs: 9 }, { champion: 'Jax', champion_name: 'Jax', games: 1, wins: 1, average: [2, 1, 3], cs: 6 }], played: PLAYED }
test('each player has a page with numbers, form, champions and games', async () => {
  answers['/api/groups/1/players/k'] = [200, KAIS]
  answers['/api/groups/1/trends'] = [200, { games: 6, wins: 4, needed: 10, last: [] }]
  answers['/api/groups/1/lineups/solo'] = [200, []]
  answers['/api/groups/1/games/SG2_0'] = [200, REVIEW]
  answers['/api/groups/1/games/SG2_0/notes'] = [200, []]
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /Kai\s*Top,\s*won 4 of 6/ }))
  expect(await screen.findByRole('heading', { name: 'Kai' })).toBeTruthy()
  expect(screen.getByRole('row', { name: 'CS a minute 8.5 6.4' })).toBeTruthy()
  expect(screen.getByRole('img', { name: /^CS a minute in the last 6 games as top\. The first five average 9\.0, the newest five 8\.0/ })).toBeTruthy()
  await userEvent.selectOptions(screen.getByLabelText('Champion'), 'Jax')
  expect(screen.getAllByRole('button', { name: /^Review:/ })).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: /^Review: won on Jax/ }))
  expect(await screen.findByRole('heading', { name: 'Lost from 73%' })).toBeTruthy()
})

test('a finished draft opens its runes and items, and the plan follows what you press', async () => {
  const usual = { games: 100, runes: [['Electrocute', 80]], items: [['Ludens', 60], ['Hourglass', 30], ['Rabadon', 20]] }
  answers['/api/groups/1/drafts'] = [200, DRAFTS]
  answers['/api/groups/1/live'] = [200, LIVE]
  answers['POST /api/groups/1/live/sheet'] = [200, SHEET]
  answers['/api/groups/1/champions/help'] = [200, { work: {}, items: { Ludens: { picture: 'https://x.test/l.png', gold: 2750 } }, trees: [], builds: {
    'Ahri|2': { ...usual, paged: 40, pages: [[['Electrocute', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 30]], into: { Zed: ['Aery', 40, 15, 25] }, versus: { magic: [["Banshee's", 30, 12]], physical: [] } },
    'Zed|2': { ...usual, magic: 60 }, 'Lux|4': { ...usual, magic: 90 }, 'Teemo|0': { ...usual, magic: 80 } } }]
  const theirs = [['Zed', 'mid'], ['Lux', 'support'], ['Teemo', 'top'], ['Jinx', 'adc'], ['Vi', 'jungle']].map(([champion, role]) => ({ champion, role }))
  localStorage.setItem('draft:1', JSON.stringify({ ...empty(), ours: { mid: 'Ahri', top: 'Ornn', jungle: 'Sejuani', adc: 'Ashe', support: 'Leona' }, order: ['mid', 'top', 'jungle', 'adc', 'support'], theirs, bans: { ours: BANS, theirs: BANS } }))
  localStorage.setItem('draft:seat', 'mid')
  history.replaceState(null, '', '/#draft')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Open runes and items' }))
  expect((await screen.findByRole('button', { name: /Mid.*Ahri/, pressed: true }))).toBeTruthy()
  expect((await screen.findByText(/Into Zed/)).textContent).toBe("Into Zed, 40% take Aery. It's usually 15%.")
  expect(screen.getByText(/of pages/).textContent).toBe('75% of pages')
  expect(screen.getByText(/mostly magic/).textContent).toContain("Banshee's (30%, usually 12%)")
  await userEvent.click(screen.getByRole('button', { name: /^Hourglass/ }))
  await userEvent.click(screen.getByRole('button', { name: /^Ludens/ }))
  expect(screen.getByText(/Hourglass, then Ludens/).textContent).toContain('2,750 gold')
})

test('the draft has a chat that knows the board, and shows lists and bold words', async () => {
  answers['/api/groups/1/drafts'] = [200, { collected: 100, needed: 1000, tables: null, players: {}, drafts: [] }]
  answers['/api/groups/1/live'] = [200, LIVE]
  answers['POST /api/groups/1/live/ask'] = [200, { answer: 'Take **Electrocute**.\n- Short trades\n- <b>No markup</b>', sources: [{ title: 'Mid tips', url: 'https://www.reddit.com/r/x/1' }], pictures: { Electrocute: 'https://ddragon.leagueoflegends.com/cdn/img/e.png' } }]
  HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) { this.open = true }
  history.replaceState(null, '', '/#draft')
  render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Skip to picks' }))
  await userEvent.click(screen.getByRole('button', { name: /^Blue side/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Back to bans' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Ask Ripple' }))
  await userEvent.selectOptions(screen.getByLabelText('I play'), 'mid')
  await userEvent.click(screen.getByRole('button', { name: 'Who should we ban, and why?' }))
  const rune = await screen.findByText('Electrocute')
  expect(rune.closest('b')).toBeTruthy()
  expect(rune.querySelector('img')!.src).toBe('https://ddragon.leagueoflegends.com/cdn/img/e.png')
  expect(screen.getByText('<b>No markup</b>').tagName).toBe('LI')
  expect(screen.getByRole('link', { name: 'Mid tips' }).getAttribute('href')).toBe('https://www.reddit.com/r/x/1')
  const body = sent.at(-1)?.body as { draft: object; question: string }
  expect(body.draft).toMatchObject({ side: 'blue', turn: 'our ban', seat: 2, ideas: [] })
  await userEvent.click(screen.getByRole('button', { name: 'Poke Ripple' }))
  expect(screen.getByText(/tickles/)).toBeTruthy()
})
