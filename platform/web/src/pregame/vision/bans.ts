// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Finds the bans and picks in a screenshot by comparing it with the champion pictures the page already holds. Plain math on
// pixels: nothing is uploaded and no AI runs. Pure functions, so the tests can feed them made-up screenshots.

/** RGBA pixels, the same shape as a canvas ImageData. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export interface Box { x: number; y: number; size: number }
export interface Spot extends Box {
  id: string | null           // null: an icon we can't name, or an empty slot
  sure: boolean
  empty: boolean
  options: string[]           // best guesses first
  score: number
}
export interface Found { ours: Spot[]; theirs: Spot[] }

const COARSE = 8, FINE = 18, PARTS = 14
/** How alike two pictures must be (1 is the same), and how far ahead of the next champion, before we name it. */
const SURE = 0.8, AHEAD = 0.07, MAYBE = 0.55
const LOOKS = 700
const SMALLEST = 16, LARGEST = 96, STEP = 1.13

interface Sums { w: number; h: number; ch: Float64Array[] }           // running totals of r, g, b and light
export function sums(p: Pixels): Sums {
  const w = p.width, h = p.height, ch = [0, 1, 2, 3].map(() => new Float64Array((w + 1) * (h + 1)))
  for (let c = 0; c < 3; c++) { const s = ch[c]
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += p.data[(y * w + x) * 4 + c]; s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row } } }
  const [r, g, b, l] = ch
  for (let i = 0; i < l.length; i++) l[i] = 0.3 * r[i] + 0.59 * g[i] + 0.11 * b[i]
  return { w, h, ch }
}
/** Average color of a box with fractional corners rounded to whole pixels, never thinner than one. */
function mean(s: Sums, c: number, x0: number, y0: number, x1: number, y1: number): number {
  const a = Math.max(0, Math.min(s.w - 1, Math.round(x0))), b = Math.max(0, Math.min(s.h - 1, Math.round(y0)))
  const d = Math.max(a + 1, Math.min(s.w, Math.round(x1))), e = Math.max(b + 1, Math.min(s.h, Math.round(y1))), W = s.w + 1, t = s.ch[c]
  return (t[e * W + d] - t[b * W + d] - t[e * W + a] + t[b * W + a]) / ((d - a) * (e - b))
}
/** The cells of an n by n grid inside a circle. Corners are ignored, so round icons read as well as square ones. */
const disc = (n: number) => Uint16Array.from({ length: n * n }, (_, i) => i).filter((i) => Math.hypot((i % n) + 0.5 - n / 2, Math.floor(i / n) + 0.5 - n / 2) <= n / 2 + 0.2)
const DISC: Record<number, Uint16Array> = { [COARSE]: disc(COARSE), [FINE]: disc(FINE) }
const outside = (n: number) => { const inside = new Set(disc(n)); return Uint16Array.from({ length: n * n }, (_, i) => i).filter((i) => !inside.has(i)) }
const RIM: Record<number, Uint16Array> = { [COARSE]: outside(COARSE), [FINE]: outside(FINE) }
/** Makes the average 0 and the length 1, so brightness and contrast stop mattering. Returns the spread it had. */
function level(v: Float32Array, n: number): number {
  const cells = DISC[n], rim = RIM[n], many = cells.length
  let m = 0, q = 0
  for (let c = 0; c < many; c++) { const x = v[cells[c]]; m += x; q += x * x }
  m /= many
  const k = Math.sqrt(Math.max(0, q - many * m * m)), scale = k > 1e-3 ? 1 / k : 0
  for (let c = 0; c < many; c++) { const i = cells[c]; v[i] = (v[i] - m) * scale }
  for (let c = 0; c < rim.length; c++) v[rim[c]] = 0
  return k / Math.sqrt(many)
}
/** For each cell of a line, the five cells around it, stopping at the ends. */
const around = (n: number) => Uint16Array.from({ length: n * 5 }, (_, i) => Math.min(n - 1, Math.max(0, Math.floor(i / 5) + (i % 5) - 2)))
const NEAR: Record<number, Uint16Array> = { [COARSE]: around(COARSE), [FINE]: around(FINE) }
/** What stands out from its surroundings. Smooth backgrounds can resemble a picture's light and dark, but not this. */
function sharp(v: Float32Array, n: number): Float32Array {
  const half = new Float32Array(n * n), out = new Float32Array(n * n), cells = DISC[n], near = NEAR[n]
  for (let y = 0; y < n; y++) for (let x = 0, o = y * n; x < n; x++) half[o + x] = v[o + near[x * 5]] + v[o + near[x * 5 + 1]] + v[o + x] + v[o + near[x * 5 + 3]] + v[o + near[x * 5 + 4]]
  for (let c = 0; c < cells.length; c++) { const k = cells[c], x = k % n, y = ((k - x) / n) * 5; out[k] = v[k] - (half[near[y] * n + x] + half[near[y + 1] * n + x] + half[k] + half[near[y + 3] * n + x] + half[near[y + 4] * n + x]) / 25 }
  level(out, n)
  return out
}
interface Look { light: Float32Array; edge: Float32Array; spread: number }
/** One picture as numbers: where it is light and dark, and what stands out from its surroundings. */
function shape(s: Sums, x: number, y: number, size: number): Look {
  const n = FINE, light = new Float32Array(n * n), q = size / n
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) light[j * n + i] = mean(s, 3, x + i * q, y + j * q, x + (i + 1) * q, y + (j + 1) * q)
  const spread = level(light, n)
  return { light, edge: sharp(light, n), spread }
}
/** How red and how blue each part is. Bans may be drawn gray, so this only ever helps a match. */
function tint(s: Sums, x: number, y: number, size: number): { red: Float32Array; blue: Float32Array; color: number } {
  const n = FINE, red = new Float32Array(n * n), blue = new Float32Array(n * n), q = size / n
  for (const k of DISC[n]) {
    const i = k % n, j = Math.floor(k / n), at = (c: number) => mean(s, c, x + i * q, y + j * q, x + (i + 1) * q, y + (j + 1) * q), l = at(3)
    red[k] = at(0) - l; blue[k] = at(2) - l
  }
  return { red, blue, color: Math.max(level(red, n), level(blue, n)) }
}
const dot = (a: Float32Array, b: Float32Array) => { let x = 0; for (let i = 0; i < a.length; i++) x += a[i] * b[i]; return x }

/** How much of each side is left off, for the two crops we compare with. The search uses something in between. */
const RIMS = [0.06, 0.12], INNER = 0.08
interface Face { id: string; coarse: Float32Array; crops: (Look & ReturnType<typeof tint>)[] }
export interface Faces { list: Face[]; axes: Float32Array[]; short: Float32Array }

/** Gets the champion pictures ready once: a small copy for searching, larger ones for deciding. */
export function prepare(pictures: Record<string, Pixels>): Faces {
  const list = Object.entries(pictures).map(([id, p]): Face => {
    const s = sums(p), z = p.width, coarse = new Float32Array(COARSE * COARSE), q = (z * (1 - 2 * INNER)) / COARSE, o = z * INNER
    for (let j = 0; j < COARSE; j++) for (let i = 0; i < COARSE; i++) coarse[j * COARSE + i] = mean(s, 3, o + i * q, o + j * q, o + (i + 1) * q, o + (j + 1) * q)
    level(coarse, COARSE)
    coarse.set(sharp(coarse, COARSE))
    // The pictures have a dark rim that says nothing and that screens often trim, so leave it out.
    return { id, coarse, crops: RIMS.map((k) => ({ ...shape(s, z * k, z * k, z * (1 - 2 * k)), ...tint(s, z * k, z * k, z * (1 - 2 * k)) })) }
  })
  // The few directions in which champion pictures differ most (principal components, by repeated multiplication).
  const D = COARSE * COARSE, axes: Float32Array[] = []
  for (let k = 0; k < PARTS; k++) {
    let v = Float32Array.from({ length: D }, (_, i) => Math.sin(i * (k + 1) + k))
    for (let turn = 0; turn < 40; turn++) {
      const next = new Float32Array(D)
      for (const f of list) { const d = dot(f.coarse, v); for (let i = 0; i < D; i++) next[i] += d * f.coarse[i] }
      for (const a of axes) { const d = dot(next, a); for (let i = 0; i < D; i++) next[i] -= d * a[i] }
      const n = Math.sqrt(dot(next, next)) || 1
      for (let i = 0; i < D; i++) next[i] /= n
      v = next
    }
    axes.push(v)
  }
  const short = new Float32Array(list.length * PARTS)
  list.forEach((f, i) => { const v = axes.map((a) => dot(f.coarse, a)), n = Math.hypot(...v) || 1; v.forEach((x, k) => { short[i * PARTS + k] = x / n }) })
  return { list, axes, short }
}

/** Compares one box with champions and nudges it to where it fits best. The box is an icon without its rim; the answer includes the rim. */
function decide(s: Sums, faces: Faces, box: Box, only?: number[], reach = 0.12): Spot {
  const pool = only ?? faces.list.map((_, i) => i), best = new Map<number, { score: number; crop: number }>()
  let at = box, top = -1, spread = 0
  const tries = (from: Box, steps: number[], sizes: number[]) => {
    for (const z of sizes) for (const dy of steps) for (const dx of steps) {
      const size = from.size * z, x = from.x + dx * from.size + (from.size - size) / 2, y = from.y + dy * from.size + (from.size - size) / 2
      if (x < -1 || y < -1 || x + size > s.w + 1 || y + size > s.h + 1) continue
      const p = shape(s, x, y, size)
      for (const i of pool) faces.list[i].crops.forEach((c, crop) => {
        const score = 0.5 * dot(p.light, c.light) + 0.5 * dot(p.edge, c.edge)
        if (score > (best.get(i)?.score ?? -1)) best.set(i, { score, crop })
        if (score > top) { top = score; at = { x, y, size }; spread = p.spread }
      })
    }
  }
  tries(box, [-reach, 0, reach], [0.9, 1, 1.1])
  if (top > 0.45) tries(at, [-0.05, 0, 0.05], [0.95, 1, 1.05])
  const seen = tint(s, at.x, at.y, at.size)
  if (seen.color > 7) for (const [i, b] of best) {
    const c = faces.list[i].crops[b.crop]
    if (c.color > 7) b.score = Math.max(b.score, 0.75 * b.score + 0.125 * (dot(seen.red, c.red) + dot(seen.blue, c.blue)))
  }
  const order = [...best].sort((a, b) => b[1].score - a[1].score)
  top = order[0]?.[1].score ?? -1
  const ahead = order.length > 1 ? top - order[1][1].score : 1
  const empty = spread < 7
  const rim = RIMS[order[0]?.[1].crop ?? 0], full = at.size / (1 - 2 * rim)
  return { x: at.x - rim * full, y: at.y - rim * full, size: full, id: !empty && top >= MAYBE ? faces.list[order[0][0]].id : null, sure: !empty && ((top >= SURE && ahead >= AHEAD) || (top >= 0.68 && ahead >= 0.2)), empty, score: top, options: order.slice(0, 3).map(([i]) => faces.list[i].id) }
}

/** An open slot: nothing around its middle, where a portrait would fill it. Riot draws a helmet for "no ban" and a role sign or a bare
 * circle for "not picked yet". The lower right is left out, because our own slots have a button there. */
export function hollow(s: Sums, b: Box): boolean {
  const cx = b.x + b.size / 2, cy = b.y + b.size / 2, cell = b.size / FINE, seen: number[] = []
  for (let a = 0; a < 40; a++) {
    const t = (a / 40) * 2 * Math.PI, dx = Math.cos(t), dy = Math.sin(t)
    if (dx > 0 && dy > 0) continue
    for (const r of [0.31, 0.36]) { const x = cx + dx * r * b.size, y = cy + dy * r * b.size; seen.push(mean(s, 3, x - cell / 2, y - cell / 2, x + cell / 2, y + cell / 2)) }
  }
  // The slot of whoever is picking now glows on one side, so the few odd spots don't count.
  const m = middle(seen), off = seen.map((x) => Math.abs(x - m)).sort((a, b) => a - b)
  return off[Math.floor(off.length * 0.8)] < 6
}
/** What is in a slot, once we know where it is: a champion, one we can't name, or nobody. */
const slotOf = (s: Sums, d: Spot, box: Box): Spot => (d.sure ? d : hollow(s, box) ? { ...d, ...box, id: null, empty: true } : { ...d, id: null })

interface Hit extends Box { near: number[]; rough: number }
/** Slides over the picture at one icon size and keeps the places that look like some champion. */
function sweep(s: Sums, faces: Faces, size: number, bottom: number): Hit[] {
  const q = size / COARSE, w = Math.floor(s.w / q), h = Math.floor(bottom / q), n = faces.list.length, out: Hit[] = []
  if (w < COARSE || h < COARSE) return out
  const small = new Float32Array(w * h), D = COARSE * COARSE, v = new Float32Array(D), v2 = new Float32Array(PARTS)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) small[y * w + x] = mean(s, 3, x * q, y * q, (x + 1) * q, (y + 1) * q)
  for (let y = 0; y + COARSE <= h; y++) for (let x = 0; x + COARSE <= w; x++) {
    let k = 0
    for (let j = 0; j < COARSE; j++) { const row = (y + j) * w + x; for (let i = 0; i < COARSE; i++) v[k++] = small[row + i] }
    if (level(v, COARSE) < 9) continue
    v.set(sharp(v, COARSE))
    let kept = 0
    for (let p = 0; p < PARTS; p++) { const a = faces.axes[p]; let d = 0; for (let i = 0; i < D; i++) d += a[i] * v[i]; v2[p] = d; kept += d * d }
    if (kept < 0.42) continue                 // most of it is nothing like a champion picture
    const near = [-1, -1, -1, -1, -1, -1], how = [-1, -1, -1, -1, -1, -1]
    for (let f = 0; f < n; f++) { let d = 0; const o = f * PARTS; for (let p = 0; p < PARTS; p++) d += faces.short[o + p] * v2[p]
      if (d > how[5]) { let k = 5
        while (k > 0 && how[k - 1] < d) { how[k] = how[k - 1]; near[k] = near[k - 1]; k-- }
        how[k] = d; near[k] = f } }
    if (how[0] > 0.6) out.push({ x: x * q, y: y * q, size, near, rough: how[0] * Math.sqrt(kept) })
  }
  return out
}
const clash = (a: Box, b: Box) => Math.abs(a.x + a.size / 2 - b.x - b.size / 2) < 0.5 * Math.max(a.size, b.size) && Math.abs(a.y + a.size / 2 - b.y - b.size / 2) < 0.5 * Math.max(a.size, b.size)
const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const breathe = () => new Promise<void>((r) => setTimeout(r))

/** Every place in the picture that is clearly a champion icon. `tick` hears how far it is, from 0 to 1. */
export async function icons(p: Pixels, faces: Faces, tick?: (x: number) => void, share = 1, from = SMALLEST, to = LARGEST, step = STEP): Promise<Spot[]> {
  const s = sums(p), sizes: number[] = []
  for (let z = from; z <= Math.min(to, p.width, p.height); z *= step) sizes.push(z)
  const hits: Hit[] = []
  for (const [i, z] of sizes.entries()) { hits.push(...sweep(s, faces, z, p.height * share)); tick?.((0.8 * (i + 1)) / sizes.length); await breathe() }
  hits.sort((a, b) => b.rough - a.rough)
  // Several sizes and places answer for one icon. Take the best few of each neighborhood to the closer look.
  const spots: Spot[] = [], looked: Hit[] = []
  for (const h of hits) {
    if (looked.length > LOOKS) break
    if (looked.filter((x) => clash(x, h)).length >= 6 || spots.some((x) => x.score > 0.9 && clash(x, h))) continue
    looked.push(h)
    const d = decide(s, faces, h, h.near)
    if (d.id && d.score >= 0.72) spots.push(d)
    if (looked.length % 40 === 0) { tick?.(0.8 + (0.2 * looked.length) / LOOKS); await breathe() }
  }
  const out: Spot[] = []
  for (const x of spots.sort((a, b) => b.score - a.score)) if (!out.some((y) => clash(x, y))) out.push(x)
  return out
}

/** Icons of one size stacked under each other are the champion grid or a team's picks, not bans. */
const columns = (all: Spot[], row: Spot[], size: number) => row.filter((x) => all.some((o) => Math.abs(o.size - size) < 0.16 * size && Math.abs(o.x - x.x) < 0.25 * size && Math.abs(o.y - x.y) > 0.8 * size)).length >= Math.max(1, row.length / 3)

/** Picks the ban row out of all icons: one line, at most five a side, above the champion grid. */
export function banRow(all: Spot[]): Spot[][] | null {
  const alike = (a: Box, b: Box) => Math.abs(a.size - b.size) < 0.16 * Math.max(a.size, b.size)
  const rows: { groups: Spot[][]; y: number; n: number; size: number; long: boolean }[] = []
  const used = new Set<Spot>()
  for (const seed of all) {
    if (used.has(seed)) continue
    const row = all.filter((x) => alike(x, seed) && Math.abs(x.y + x.size / 2 - seed.y - seed.size / 2) < 0.3 * seed.size).sort((a, b) => a.x - b.x)
    row.forEach((x) => used.add(x))
    const size = middle(row.map((x) => x.size)), gaps = row.slice(1).map((x, i) => x.x - row[i].x), pitch = Math.min(...gaps, Infinity)
    // The two teams are far apart: split at the widest gap when it is clearly wider than a missing ban or two.
    const wide = Math.max(...gaps, 0), cut = wide > Math.max(4.2 * Math.min(pitch, 2 * size), 5 * size) ? gaps.indexOf(wide) + 1 : row.length
    const groups = [row.slice(0, cut), row.slice(cut)].filter((g) => g.length)
    if (columns(all, row, size)) continue
    rows.push({ groups, y: seed.y, n: row.length, size, long: groups.some((g) => g.length > 5 || g.at(-1)!.x - g[0].x > 4.6 * Math.min(pitch, 2 * size)) && row.length > 1 })
  }
  // A line of the champion grid has more than five in a run. Shorter lines of the same size below it belong to the grid.
  const grid = rows.filter((r) => r.long)
  const good = rows.filter((r) => !r.long && !grid.some((g) => Math.abs(g.size - r.size) < 0.16 * g.size && g.y < r.y))
  good.sort((a, b) => Number(b.n >= 2) - Number(a.n >= 2) || a.y - b.y)
  return good[0] ? good[0].groups : null
}

/** Fills the gaps in one team's row: a slot we couldn't read is "unsure", a flat one is empty. */
function complete(s: Sums, faces: Faces, group: Spot[]): Spot[] {
  const size = middle(group.map((x) => x.size)), mid = (x: Box) => x.x + x.size / 2 - size / 2   // measured from the middles, because sizes wobble
  const y = middle(group.map((x) => x.y + x.size / 2)) - size / 2, first = mid(group[0]), end = mid(group.at(-1)!)
  const place = (x: number) => decide(s, faces, { x: x + INNER * size, y: y + INNER * size, size: size * (1 - 2 * INNER) }, undefined, 0.08)
  // How far apart the slots are. A missing ban makes a gap look double, so try each way of dividing the row and keep
  // the one that turns up the most champions in between.
  let pitch = 0, slots = new Map<number, Spot>(), most = -1
  const ways = group.length > 1 ? [1, 2, 3, 4, 5, 6, 7, 8].map((n) => (end - first) / n).filter((p) => p > 0.98 * size && p < 2.1 * size) : [1.05, 1.12, 1.2, 1.3, 1.42, 1.56, 1.72].map((k) => k * size)
  for (const p of ways) {
    const at = new Map<number, Spot>()
    for (const x of group) { const k = (mid(x) - first) / p; if (Math.abs(k - Math.round(k)) < 0.2) at.set(Math.round(k), x) }
    if (at.size < group.length) continue
    const n = Math.max(...at.keys())
    for (const k of n ? Array.from({ length: n }, (_, i) => i) : [-1, 1]) if (!at.has(k)) { const d = place(first + k * p); if (n || d.sure) at.set(k, d) }
    const good = [...at.values()].filter((x) => x.sure).length - 0.1 * at.size
    if (good > most) { most = good; pitch = p; slots = at }
  }
  if (!pitch || slots.size < 2) return group
  const look = (k: number) => place(first + k * pitch)
  for (const [k, d] of slots) if (!d.sure) slots.set(k, slotOf(s, d, { x: first + k * pitch, y, size }))
  // Past the ends we only add what looks like a champion, because a missing ban and plain background look the same.
  const beyond = (step: number) => { const k = step < 0 ? Math.min(...slots.keys()) - 1 : Math.max(...slots.keys()) + 1, x = first + k * pitch; return x < 0 || x + size > s.w ? null : { k, d: look(k) } }
  while (slots.size < 6) {
    const next = [beyond(-1), beyond(1)].filter((x) => x && !x.d.empty && x.d.score >= (slots.size < 5 ? 0.62 : SURE)).sort((a, b) => b!.d.score - a!.d.score)[0]
    if (!next) break
    slots.set(next.k, next.d.sure ? next.d : { ...next.d, id: null })
  }
  return [...slots].sort((a, b) => a[0] - b[0]).map(([, x]) => x)
}

/** Reads both teams' bans. Our team is on the left in champion select. Null when there is no ban row to see. */
export async function readBans(p: Pixels, faces: Faces, tick?: (x: number) => void, seen?: Spot[]): Promise<Found | null> {
  const s = sums(p)
  // The bans sit at the top of the client, so try the upper half first. A small snip is searched whole.
  const read = (spots: Spot[]): Spot[][] | null => {
    for (let left = spots, groups = banRow(left); groups; groups = banRow(left)) {
      const full = groups.map((g) => complete(s, faces, g))
      // On a whole screen the bans sit at the sides. A run across the middle is part of the champion grid.
      const inside = (g: Spot[]) => p.height > 400 && g[0].x > p.width * 0.4 - g[0].size && g.at(-1)!.x < p.width * 0.6
      const across = (g: Spot[]) => p.height > 400 && full.length < 2 && g[0].x < p.width / 2 && g.at(-1)!.x > p.width / 2
      if (full.every((g) => g.length < 6 && !inside(g) && !across(g))) return full
      const line = full.flat(), y = line[0].y, size = line[0].size          // six in a run is the champion grid
      left = left.filter((x) => Math.abs(x.y - y) > 0.5 * size)
    }
    return null
  }
  const tall = p.height > 400
  let done = read(seen ?? await icons(p, faces, tick, tall ? 0.5 : 1))
  if (!done && tall && !seen) done = read(await icons(p, faces, tick))
  if (!done) return null
  if (done.length < 2 || done.some((g) => g.length < 5)) {
    // One team was hard to spot. We now know the height and size of the row, so search that strip closely.
    const known = done.flat(), size = middle(known.map((x) => x.size)), y = middle(known.map((x) => x.y))
    const top = Math.max(0, Math.floor(y - 0.35 * size)), tallness = Math.min(p.height, Math.ceil(y + 1.35 * size)) - top
    const strip: Pixels = { width: p.width, height: tallness, data: p.data.subarray(top * p.width * 4, (top + tallness) * p.width * 4) }
    const again = read((await icons(strip, faces, tick, 1, size * 0.74, size * 0.95, 1.06)).map((x) => ({ ...x, y: x.y + top })))
    const named = (g: Spot[][]) => g.flat().filter((x) => x.id).length
    if (again && again.length >= done.length && named(again) >= named(done)) done = again
  }
  // One lone match is more likely a coincidence than a ban row, unless the picture is a small snip.
  const named = done.flat().filter((x) => x.sure)
  if (!named.length || (named.length === 1 && p.height > 200)) return null
  if (done.length > 1) return { ours: done[0], theirs: done[1] }
  const at = done[0][0].x + (done[0].at(-1)!.x + done[0].at(-1)!.size - done[0][0].x) / 2
  return at <= p.width * 0.6 ? { ours: done[0], theirs: [] } : { ours: [], theirs: done[0] }
}

interface Line { icons: Spot[]; across: number; size: number }
/** Two teams of up to five icons of one size: two lines side by side (champion select, the scoreboard in a game), one under the
 * other, or ten in one line with a gap (a match page). The left or upper one is ours. `down`: which way each team runs. */
interface Pair extends Found { down: boolean; size: number }
function readPair(p: Pixels, faces: Faces, all: Spot[]): Pair | null {
  const s = sums(p), of = (down: boolean): Pair | null => { const f = pairUp(p, s, faces, all, down); return f && { ...f, down, size: middle([...f.ours, ...f.theirs].map((x) => x.size)) } }
  const a = of(true), b = of(false), n = (f: Pair | null) => sureIn(f).length
  // Picks are drawn larger than bans. Of one size, take the way that explains more icons.
  return a && b ? (Math.abs(a.size - b.size) > 0.2 * Math.max(a.size, b.size) ? (a.size > b.size ? a : b) : n(b) > n(a) ? b : a) : a ?? b
}
const sureIn = (f: Found | null) => (f ? [...f.ours, ...f.theirs].filter((x) => x.sure) : [])
/** `down`: the icons of a team stand under each other. Otherwise beside each other. */
function pairUp(p: Pixels, s: Sums, faces: Faces, all: Spot[], down: boolean): Found | null {
  const along = (x: Box) => (down ? x.y : x.x) + x.size / 2, across = (x: Box) => (down ? x.x : x.y) + x.size / 2
  const used = new Set<Spot>(), lines: Line[] = []
  for (const seed of all) {
    if (used.has(seed)) continue
    const line = all.filter((x) => !used.has(x) && Math.abs(x.size - seed.size) < 0.16 * seed.size && Math.abs(across(x) - across(seed)) < 0.25 * seed.size).sort((a, b) => along(a) - along(b))
    line.forEach((x) => used.add(x))
    lines.push({ icons: line, across: middle(line.map(across)), size: middle(line.map((x) => x.size)) })
  }
  const alike = (a: Line, b: Line) => Math.abs(a.size - b.size) < 0.2 * Math.max(a.size, b.size)
  const level = (a: Line, b: Line) => a.icons.filter((x) => b.icons.some((y) => Math.abs(along(x) - along(y)) < 0.3 * a.size)).length
  // Lines of one size next to each other are the champion grid. The teams stand outside of it.
  const teams = lines.filter((a) => {
    const same = lines.filter((b) => b !== a && alike(a, b) && level(a, b) >= 2), before = same.filter((b) => b.across < a.across).length
    return same.length < 2 || (!same.some((b) => Math.abs(a.across - b.across) < 2.2 * a.size) && (!before || before === same.length))
  })
  const places = (icons: Spot[], size: number): number[] | null => {      // where the five slots are along the line
    const at = icons.map(along).sort((a, b) => a - b), rows: number[] = []
    for (const x of at) if (!rows.length || x - rows.at(-1)! > 0.5 * size) rows.push(x)
    if (rows.length < 2) return null
    const span = rows.at(-1)! - rows[0]
    for (let n = rows.length - 1; n < 5; n++) { const step = span / n
      if (step > 0.98 * size && step < 3.2 * size && rows.every((x) => { const k = (x - rows[0]) / step; return Math.abs(k - Math.round(k)) < 0.16 })) return Array.from({ length: n + 1 }, (_, i) => rows[0] + i * step) }
    return null
  }
  const seen = (l: { across: number; size: number }, at: number): Spot => {
    const had = all.find((x) => Math.abs(across(x) - l.across) < 0.3 * l.size && Math.abs(along(x) - at) < 0.3 * l.size && Math.abs(x.size - l.size) < 0.2 * l.size)
    if (had?.sure) return had
    const z = l.size * (1 - 2 * INNER), a = at - z / 2, b = l.across - z / 2
    const d = decide(s, faces, { x: down ? b : a, y: down ? a : b, size: z }, undefined, 0.08)
    return slotOf(s, d, { x: (down ? l.across : at) - l.size / 2, y: (down ? at : l.across) - l.size / 2, size: l.size })
  }
  /** Fewer than five slots seen: the rest are past one of the ends, wherever more looks like a champion. */
  const five = (ls: { across: number; size: number }[], at: number[]): Spot[][] => {
    const step = at.length > 1 ? at[1] - at[0] : 0, limit = down ? p.height : p.width, size = ls[0].size
    let from = at[0], best = -Infinity
    if (at.length < 5) for (let k = 0; k <= 5 - at.length; k++) {
      const start = at[0] - k * step, extra = Array.from({ length: 5 }, (_, i) => start + i * step).filter((x) => x < at[0] - 1 || x > at.at(-1)! + 1)
      const worth = extra.reduce((sum, x) => sum + (x - size / 2 < -1 || x + size / 2 > limit + 1 ? -1 : ls.reduce((n, l) => { const d = seen(l, x); return n + (d.empty ? 0 : d.score) }, 0)), 0)
      if (worth > best + 0.02) { best = worth; from = start }
    }
    const slots = at.length < 5 ? Array.from({ length: 5 }, (_, i) => from + i * step) : at
    return ls.map((l) => slots.filter((x) => x - size / 2 >= -1 && x + size / 2 <= limit + 1).map((x) => seen(l, x)))
  }
  const named = (g: Spot[]) => g.filter((x) => x.sure).length
  const offers: { teams: Spot[][]; first: number; worth: number }[] = []
  /** At least three we're sure of. Larger icons are more likely the picks, and so are lines far apart. */
  const offer = (found: Spot[][], first: number) => {
    const n = found.reduce((x, g) => x + named(g), 0), size = middle(found.flat().map((x) => x.size)), apart = found[1] ? Math.abs(across(found[0][0]) - across(found[1][0])) / (down ? p.width : p.height) : 0
    if (n > 2) offers.push({ teams: found, first, worth: n * size * (1 + 0.5 * apart) })
  }
  /** Champions right beside a line, which were not spotted before: then it's part of the champion grid. */
  const inGrid = (found: Spot[][]) => found.some((g) => [-1, 1].some((way) => {
    const rows = g.filter((x) => x.sure).slice(0, 3)
    return [1.1, 1.3, 1.5, 1.7].some((far) => rows.filter((x) => {
      const z = x.size, a = across(x) + way * far * z, inner = z * (1 - 2 * INNER), at = { x: (down ? a : along(x)) - inner / 2, y: (down ? along(x) : a) - inner / 2, size: inner }
      return at.x > 0 && at.y > 0 && at.x + inner < p.width && at.y + inner < p.height && decide(s, faces, at).sure
    }).length > 1)
  }))
  for (const [i, a] of teams.entries()) {
    for (const b of teams.slice(i + 1)) {
      if (!alike(a, b) || Math.abs(a.across - b.across) < 1.5 * a.size || a.icons.length + b.icons.length < 3) continue
      // Champions of that size right beside them mean that both are part of the grid, even if some of it wasn't spotted.
      const inner = all.filter((x) => x.sure && Math.abs(x.size - a.size) < 0.2 * a.size && (across(x) - a.across) * (across(x) - b.across) < 0 && Math.min(Math.abs(across(x) - a.across), Math.abs(across(x) - b.across)) > 0.5 * a.size)
      if (inner.length > 2 && inner.some((x) => Math.min(Math.abs(across(x) - a.across), Math.abs(across(x) - b.across)) < 4 * a.size)) continue
      const at = places([...a.icons, ...b.icons], Math.min(a.size, b.size))
      if (at) offer(five([a, b].sort((x, y) => x.across - y.across), at), 0)
    }
    // Ten in one line, with a wider gap in the middle.
    if (a.icons.length < 2) continue
    const gaps = a.icons.slice(1).map((x, k) => along(x) - along(a.icons[k])), wide = Math.max(...gaps), cut = gaps.indexOf(wide) + 1
    if (a.icons.length > 5) { const halves = [a.icons.slice(0, cut), a.icons.slice(cut)].map((h) => places(h, a.size)); if (halves.every((h) => h)) offer(halves.map((h) => five([a], h!)[0]), 0) }
    else if (a.icons.length > 2 && a.icons.length < 6 && down) { const at = places(a.icons, a.size); if (at) offer(five([a], at), a.across > p.width / 2 ? 1 : 0) }
  }
  const top = offers.sort((x, y) => y.worth - x.worth).slice(0, 8).find((x) => !inGrid(x.teams))
  if (!top) return null
  const { teams: found, first } = top
  const [one = [], two = []] = found
  return found.length > 1 ? { ours: one, theirs: two } : first ? { ours: [], theirs: one } : { ours: one, theirs: [] }
}

/** The sizes that turn up most among the icons we're sure of, at most three, the largest first. */
function sizesOf(all: Spot[]): number[] {
  const left = all.filter((x) => x.sure).map((x) => x.size), out: number[] = []
  while (left.length && out.length < 3) {
    const near = left.map((z) => left.filter((y) => Math.abs(y - z) < 0.12 * z)), best = near.sort((a, b) => b.length - a.length)[0]
    out.push(middle(best)); for (const y of best) left.splice(left.indexOf(y), 1)
  }
  return out.sort((a, b) => b - a)
}
/** A champion is only in a game once. The place that looks less like it is asked about instead. */
function unique(f: Found): Found {
  const flat = [...f.ours, ...f.theirs]
  const once = (x: Spot): Spot => (x.sure && flat.some((y) => y !== x && y.sure && y.id === x.id && (y.score > x.score || (y.score === x.score && flat.indexOf(y) < flat.indexOf(x)))) ? { ...x, sure: false, id: null } : x)
  return { ours: f.ours.map(once), theirs: f.theirs.map(once) }
}
/** Both teams can ban the same champion, but only one can have it. */
const shared = (f: Found) => f.ours.some((x) => x.sure && f.theirs.some((y) => y.sure && y.id === x.id))

/** Looks again at only the sizes that turned up, because the first look misses some, and adds what it finds to `all`. */
async function closer(p: Pixels, faces: Faces, all: Spot[], sizes: number[]) {
  for (const z of sizes) {
    for (const x of await icons(p, faces, undefined, 1, z * 0.74, z * 0.95, 1.06)) {
      const at = all.findIndex((y) => clash(x, y) && Math.abs(x.size - y.size) < 0.3 * x.size)
      if (at < 0) all.push(x); else if (x.score > all[at].score) all[at] = x
    }
  }
}

/** Where champion select draws its slots, measured on a real screenshot of the 1280 by 720 client. Other sizes are the same picture, scaled. */
interface Seat { ban: boolean; ours: boolean; i: number; x: number; y: number; size: number }
const CLIENT = { w: 1280, h: 720, ban: 27, pick: 62 }
const SEATS: Seat[] = [0, 1, 2, 3, 4].flatMap((i): Seat[] => [
  { ban: true, ours: true, i, x: 29 + 40 * i, y: 43, size: CLIENT.ban }, { ban: true, ours: false, i, x: 1090 + 40 * i, y: 43, size: CLIENT.ban },
  { ban: false, ours: true, i, x: 85, y: 133 + 80 * i, size: CLIENT.pick }, { ban: false, ours: false, i, x: 1223, y: 133 + 80 * i, size: CLIENT.pick },
])
const EARLY = -30      // a teammate who hasn't had a turn yet has no spells shown, which moves the portrait left
/** Where a slot is in the picture: x is k * x - s * y + dx, y is s * x + k * y + dy. `s` is 0 unless the picture is tilted. */
interface Fit { k: number; s: number; dx: number; dy: number; hits: number }
const TILT = 0.06      // a photo held about three degrees off
const put = (f: Fit, x: { x: number; y: number }) => ({ x: f.k * x.x - f.s * x.y + f.dx, y: f.s * x.x + f.k * x.y + f.dy })
/** The scale and place of the client that put the most icons in its slots. `tilted`: a photo of the screen, so it may lean a little. */
function fitClient(all: Spot[], near?: number, tilted = false): Fit | null {
  const sure = all.filter((x) => x.sure), mid = sure.map((x) => ({ x: x.x + x.size / 2, y: x.y + x.size / 2, size: x.size }))
  let best: Fit | null = null
  const off = (f: Fit, o: { x: number; y: number }, x: Seat) => { const at = put(f, x); return Math.hypot(o.x - at.x, o.y - at.y) }
  const match = (z: number, k: number, seat: Seat) => Math.abs(z / (k * seat.size) - 1) < 0.2
  for (const [m, a] of mid.entries()) for (const b of mid.slice(m + 1)) for (const p of SEATS) for (const q of SEATS) {
    const far = Math.hypot(p.x - q.x, p.y - q.y)
    if (p === q || far < 39) continue
    const ux = q.x - p.x, uy = q.y - p.y, vx = b.x - a.x, vy = b.y - a.y, turned = (ux * vy - uy * vx) / (ux * vx + uy * vy)
    if (tilted && (ux * vx + uy * vy <= 0 || Math.abs(turned) > TILT || far < 300)) continue
    const k = Math.hypot(vx, vy) / far / (tilted ? Math.hypot(1, turned) : 1), s = tilted ? k * turned : 0
    if (k < 0.5 || k > 3 || !match(a.size, k, p) || !match(b.size, k, q) || (near && Math.abs(k / near - 1) > 0.04)) continue
    const f: Fit = { k, s, dx: (a.x + b.x - k * (p.x + q.x) + s * (p.y + q.y)) / 2, dy: (a.y + b.y - k * (p.y + q.y) - s * (p.x + q.x)) / 2, hits: 0 }
    if (off(f, a, p) > 3 * k) continue
    f.hits = SEATS.filter((x) => mid.some((o) => match(o.size, k, x) && off(f, o, x) < 5 * k)).length
    if (!best || f.hits > best.hits) best = f
  }
  // Two icons only give it roughly. Use all of them: the line that fits best through where they are and where they should be.
  for (let turn = 0; best && turn < 2; turn++) {
    const f: Fit = best, on = SEATS.flatMap((x) => { const o = mid.find((o) => match(o.size, f.k, x) && off(f, o, x) < 5 * f.k); return o ? [{ o, x }] : [] })
    const avg = (of: (e: (typeof on)[number]) => number) => on.reduce((n, e) => n + of(e), 0) / on.length, X = avg((e) => e.x.x), Y = avg((e) => e.x.y), U = avg((e) => e.o.x), V = avg((e) => e.o.y)
    const wide = avg((e) => (e.x.x - X) ** 2 + (e.x.y - Y) ** 2), k = avg((e) => (e.x.x - X) * (e.o.x - U) + (e.x.y - Y) * (e.o.y - V)) / wide
    const s = tilted ? avg((e) => (e.x.x - X) * (e.o.y - V) - (e.x.y - Y) * (e.o.x - U)) / wide : 0
    if (!Number.isFinite(k) || k <= 0) break
    best = { k, s, dx: U - k * X + s * Y, dy: V - k * Y - s * X, hits: on.length }
  }
  return best
}
/** How large the client is, from the champion grid in its middle: six in a row, 101 apart, and rows 96 apart. */
function gridScale(all: Spot[], tilted = false): number | null {
  const sure = all.filter((x) => x.sure), steps = (d: number, step: number) => Math.abs(d / step - Math.round(d / step)) < 0.05 && Math.abs(Math.round(d / step)) < 6
  let best = 0, most = 3
  for (const a of sure) for (const b of sure) for (let n = 1; n < 6; n++) {
    const lean = tilted ? (b.y - a.y) / (b.x - a.x) : 0, k = ((b.x - a.x) * (1 + lean * lean / 2)) / (101 * n)
    if (k < 0.5 || Math.abs(lean) > TILT || (!tilted && Math.abs(a.y - b.y) > 4 * k) || Math.abs(a.size / (72 * k) - 1) > 0.08) continue
    const on = sure.filter((x) => Math.abs(x.size / (72 * k) - 1) < 0.08 && steps(x.x - a.x + lean * (x.y - a.y), 101 * k) && steps(x.y - a.y - lean * (x.x - a.x), 96 * k)).length
    if (on > most) { most = on; best = k }
  }
  return best || null
}
/** Reads every slot of the client. Slots past the edge of the picture are left out. The page gets a turn now and then. */
async function readClient(p: Pixels, faces: Faces, fit: Fit, tick?: (x: number) => void): Promise<{ bans: Found | null; picks: Found | null }> {
  const s = sums(p)
  let read = 0, paused = performance.now()
  const look = (seat: Seat, shift = 0): Spot | null => {
    const size = seat.size * fit.k, at = put(fit, { x: seat.x + shift, y: seat.y }), box = { x: at.x - size / 2, y: at.y - size / 2, size }
    if (box.x < -0.15 * size || box.y < -0.15 * size || box.x + size > p.width + 0.15 * size || box.y + size > p.height + 0.15 * size) return null
    return slotOf(s, decide(s, faces, { x: box.x + INNER * size, y: box.y + INNER * size, size: size * (1 - 2 * INNER) }, undefined, 0.08), box)
  }
  const team = async (ban: boolean, ours: boolean) => {
    const out: Spot[] = []
    for (const x of SEATS.filter((x) => x.ban === ban && x.ours === ours).sort((a, b) => a.i - b.i)) {
      const one = look(x), other = !ban && ours && !one?.sure ? look(x, EARLY) : null, best = other?.sure || (other?.empty && !one?.empty) ? other : one
      if (best) out.push(best)
      read++
      if (performance.now() - paused > 150) { tick?.(0.8 + (0.2 * read) / SEATS.length); await breathe(); paused = performance.now() }
    }
    return out
  }
  const both = async (ban: boolean): Promise<Found | null> => { const f = { ours: await team(ban, true), theirs: await team(ban, false) }; return f.ours.length + f.theirs.length ? f : null }
  const picks = await both(false)
  return { bans: await both(true), picks: picks && unique(picks) }
}
/** A picture of just the client's window: look only where its slots are. */
async function clientWindow(p: Pixels, faces: Faces, tick?: (x: number) => void): Promise<Fit | null> {
  if (Math.abs(p.width / p.height / (CLIENT.w / CLIENT.h) - 1) > 0.05 || p.width < 700) return null
  const k = p.width / CLIENT.w, all: Spot[] = []
  const part = async (x: number, y: number, w: number, h: number, size: number, done: number) => {
    const x0 = Math.max(0, Math.round(x * k)), y0 = Math.max(0, Math.round(y * k)), W = Math.min(p.width, Math.round((x + w) * k)) - x0, H = Math.min(p.height, Math.round((y + h) * k)) - y0
    const data = new Uint8ClampedArray(W * H * 4)
    for (let r = 0; r < H; r++) data.set(p.data.subarray(((y0 + r) * p.width + x0) * 4, ((y0 + r) * p.width + x0 + W) * 4), r * W * 4)
    for (const i of await icons({ width: W, height: H, data }, faces, undefined, 1, size * k * 0.78, size * k * 0.92, 1.07)) all.push({ ...i, x: i.x + x0, y: i.y + y0 })
    tick?.(done)
  }
  await part(0, 15, 230, 55, CLIENT.ban, 0.2); await part(1050, 15, 230, 55, CLIENT.ban, 0.4)
  await part(0, 80, 140, 410, CLIENT.pick, 0.6); await part(1165, 80, 115, 410, CLIENT.pick, 0.8)
  const fit = fitClient(all, k), sure = all.filter((x) => x.sure).length
  return fit && fit.hits >= 2 && fit.hits >= 0.7 * sure ? fit : null
}

/** Everything a picture shows of a draft. When it holds one set of ten, `banning` settles what a row of icons is. */
export async function readBoard(p: Pixels, faces: Faces, tick?: (x: number) => void, banning = false): Promise<{ bans: Found | null; picks: Found | null }> {
  const whole = await clientWindow(p, faces, tick)
  if (whole) return readClient(p, faces, whole, tick)
  const tall = p.height > 100, all = await icons(p, faces, (x) => tick?.(0.45 * x))
  const scale = gridScale(all)      // champion select somewhere on a larger screen
  if (scale) {
    await closer(p, faces, all, [CLIENT.pick * scale, CLIENT.ban * scale])
    const fit = fitClient(all, scale)
    if (fit && fit.hits >= 3) return readClient(p, faces, fit, tick)
  }
  const slanted = gridScale(all, true)      // a photo of the screen, held a little askew
  if (slanted) {
    const more = [...all]
    await closer(p, faces, more, [CLIENT.pick * slanted, CLIENT.ban * slanted])
    const fit = fitClient(more, slanted, true)
    if (fit && fit.hits >= 5) return readClient(p, faces, fit, tick)
  }
  let main = tall ? readPair(p, faces, all) : null
  if (tall) for (const z of sizesOf(all)) {
    if (main && (sureIn(main).length >= 9 && z < 1.2 * main.size)) break
    await closer(p, faces, all, [z]); main = readPair(p, faces, all) ?? main
  }
  tick?.(0.6)
  // One team was hard to spot. The other one stands at the same heights, so search those strips closely.
  const lone = main?.down ? (!main.ours.length ? main.theirs : !main.theirs.length ? main.ours : null) : null
  if (lone && tall) {
    const z = middle(lone.map((x) => x.size)), more = [...all]
    for (const x of lone) {
      const top = Math.max(0, Math.floor(x.y - 0.3 * z)), rows = Math.min(p.height, Math.ceil(x.y + 1.3 * z)) - top
      const strip: Pixels = { width: p.width, height: rows, data: p.data.subarray(top * p.width * 4, (top + rows) * p.width * 4) }
      for (const y of await icons(strip, faces, undefined, 1, z * 0.76, z * 0.94, 1.07)) { const at = { ...y, y: y.y + top }; if (!more.some((o) => clash(o, at) && Math.abs(o.size - at.size) < 0.3 * z)) more.push(at) }
    }
    const found = readPair(p, faces, more)
    if (sureIn(found).length > sureIn(main).length) { main = found; all.splice(0, all.length, ...more) }
  }
  tick?.(0.7)
  // A part of champion select, without the grid: nearly everything we found is in one of its slots.
  const fit = fitClient(all)
  if (fit && fit.hits >= 4 && fit.hits >= 0.8 * all.filter((x) => x.sure).length) return readClient(p, faces, fit, tick)
  const askew = fitClient(all, undefined, true)
  if (askew && askew.hits >= 9) return readClient(p, faces, askew, tick)
  if (!main) {
    // Before the first ban the only champions are those to choose from. Bans are far smaller.
    const bans = await readBans(p, faces, (x) => tick?.(0.7 + 0.3 * x), tall ? undefined : all), grid = scale ?? slanted
    return { picks: null, bans: grid && sureIn(bans).some((x) => x.size > 50 * grid) ? null : bans }
  }
  // The rest of the picture, without the ten just read. Bans are smaller, and nobody is both banned and picked.
  const big = main, own = [...big.ours, ...big.theirs], ids = new Set(sureIn(big).map((x) => x.id)), rest = all.filter((x) => !own.some((y) => clash(x, y)))
  const fits = (f: Found | null): Found | null => { const got = sureIn(f); return got.length >= 3 && !got.some((x) => ids.has(x.id)) && middle(got.map((x) => x.size)) < 0.9 * big.size ? f : null }
  const search = async () => fits(await readBans(p, faces, undefined, rest)) ?? fits(readPair(p, faces, rest))
  let bans = await search()
  if (sureIn(bans).length < 8) {
    await closer(p, faces, rest, sizesOf(rest.filter((x) => x.size < 0.9 * big.size)))
    const found = await search()
    if (sureIn(found).length > sureIn(bans).length) bans = found
  }
  tick?.(1)
  // Alone, ten icons are picks if each team runs down, and bans if they run across: that's how the game draws them.
  if (!bans && (shared(big) || (!big.down && banning))) return { picks: null, bans: big }
  if (!bans && !big.down && big.size < 60) return { picks: null, bans: big }
  return { picks: unique(big), bans }
}
