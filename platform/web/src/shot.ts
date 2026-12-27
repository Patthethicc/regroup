// Turns a screenshot into bans and picks. Everything happens in this page: the picture is never sent or saved.
import type { Board, Seat, Tools } from './board.ts'
import { ROLES, seatsFor } from './board.ts'
import { prepare, readBoard } from './pregame/vision/bans.ts'

/** `was`: somebody took it out, and this is what it was. */
export interface ShotIcon { crop: string; id: string | null; empty: boolean; options: string[]; was?: ShotIcon }
export interface Teams { ours: ShotIcon[]; theirs: ShotIcon[] }
/** What the picture shows. Null: no bans, or no picks, in it. */
export interface Shot { bans: Teams | null; picks: Teams | null }
interface Spot { x: number; y: number; size: number; id: string | null; sure: boolean; empty: boolean; options: string[] }
interface Found { ours: Spot[]; theirs: Spot[] }

const WIDEST = 2560, AGAIN = 1600
interface Seen { bans: Found | null; picks: Found | null }
const count = (b: Seen, what: (x: Spot) => boolean) => [b.bans, b.picks].flatMap((f) => (f ? [...f.ours, ...f.theirs] : [])).filter(what).length
const named = (b: Seen) => count(b, (x) => x.sure), doubts = (b: Seen) => count(b, (x) => !x.sure && !x.empty)
let ready: Promise<ReturnType<typeof prepare>> | null = null

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return { c, g: c.getContext('2d', { willReadFrequently: true })! }
}
async function portrait(patch: string, id: string): Promise<ImageData | null> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = `https://ddragon.leagueoflegends.com/cdn/${patch}.1/img/champion/${id}.png`
  try { await img.decode() } catch { return null } // a champion newer than these pictures
  const { g } = canvas(img.naturalWidth, img.naturalHeight)
  g.drawImage(img, 0, 0)
  return g.getImageData(0, 0, img.naturalWidth, img.naturalHeight)
}
const faces = (patch: string, ids: string[]) => (ready ??= Promise.all(ids.map(async (id) => [id, await portrait(patch, id)] as const)).then((all) => {
  const got = all.flatMap(([id, p]) => (p ? [[id, p] as const] : []))
  if (got.length < 0.9 * ids.length) throw new Error("The champion pictures didn't load. Check your connection and try again.")
  return prepare(Object.fromEntries(got))
}).catch((e) => { ready = null; throw e }))

/** Null when it has neither bans nor picks. */
export async function readShot(file: Blob, patch: string, ids: string[], tick: (x: number) => void, banning: boolean): Promise<Shot | null> {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That file can't be read. Use a PNG or JPG picture.") })
  const look = async (widest: number) => {
    const k = Math.min(1, widest / picture.width), { c, g } = canvas(Math.round(picture.width * k), Math.round(picture.height * k))
    g.imageSmoothingQuality = 'high'
    g.drawImage(picture, 0, 0, c.width, c.height)
    return { c, found: (await readBoard(g.getImageData(0, 0, c.width, c.height), await faces(patch, ids), tick, banning)) as Seen }
  }
  let c: HTMLCanvasElement, found: Seen
  try {
    ({ c, found } = await look(WIDEST))
    // Much left to ask about in a large picture: its icons may be bigger than we search for, so look at a smaller copy too.
    if (picture.width > 1.2 * AGAIN && doubts(found) > 4) { const small = await look(AGAIN); if (doubts(small.found) < doubts(found) && named(small.found) > named(found)) ({ c, found } = small) }
  } finally { picture.close() }
  if (!found.bans && !found.picks) return null
  const cut = (s: Spot): ShotIcon => {
    const out = canvas(64, 64)
    out.g.drawImage(c, s.x, s.y, s.size, s.size, 0, 0, 64, 64)
    return { crop: out.c.toDataURL('image/png'), id: s.sure ? s.id : null, empty: s.empty, options: s.options }
  }
  const teams = (f: Found | null) => f && { ours: f.ours.map(cut), theirs: f.theirs.map(cut) }
  return { bans: teams(found.bans), picks: teams(found.picks) }
}

/** Takes one champion out of what was read, or puts back one taken out. */
export const toggled = (x: ShotIcon): ShotIcon => x.was ?? { crop: x.crop, id: null, empty: true, options: [], was: x }

/** Puts what was read on the board. A team that wasn't in the picture keeps what it had. Nobody can be both banned and picked. */
export function applyShot(before: Board, s: Shot, tools: Tools): Board {
  let b = before
  const ids = (xs: ShotIcon[] = []) => [...new Set(xs.flatMap((x) => x.id ?? []))].slice(0, 5)
  const mine = ids(s.picks?.ours), foes = ids(s.picks?.theirs)
  if (s.picks?.ours.length) { // the picture shows who, not where: each goes where it's usually played
    const seats = seatsFor(b, mine, tools)
    b = { ...b, ours: Object.fromEntries(mine.map((c, i) => [seats[i]!, c])), order: seats }
  }
  if (s.picks?.theirs.length) b = { ...b, theirs: Array.from({ length: 5 }, (_, i) => { const id = s.picks!.theirs[i]?.id; return id && !mine.includes(id) && s.picks!.theirs.findIndex((x) => x.id === id) === i ? { champion: id, role: null } : null }) }
  // What the picture shows counts over what was on the board.
  if (!s.picks?.theirs.length) b = { ...b, theirs: b.theirs.map((e) => (e && mine.includes(e.champion) ? null : e)) }
  if (!s.picks?.ours.length) for (const x of ROLES) if (b.ours[x] && foes.includes(b.ours[x])) { const ours = { ...b.ours }; delete ours[x]; b = { ...b, ours, order: b.order.filter((y: Seat) => y !== x) } }
  const picked = new Set([...Object.values(b.ours), ...b.theirs.map((e) => e?.champion)])
  const list = (now: (string | null)[], seen: ShotIcon[] = []) => (seen.length ? Array.from({ length: 5 }, (_, i) => seen[i]?.id ?? null) : now).map((id) => (id && picked.has(id) ? null : id))
  return { ...b, bans: { ours: list(b.bans.ours, s.bans?.ours), theirs: list(b.bans.theirs, s.bans?.theirs) } }
}
