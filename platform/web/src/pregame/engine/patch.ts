// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Compares the bundled patch with a newer one. Used by the page and by "npm run refresh".
import type { Item, Plan, RuneTree } from './types.ts'
import { MOMENTS } from './types.ts'

export const patchName = (version: string) => { const [a, b] = version.split('.').map(Number); return `${a + 10}.${b}` }
export const isNewer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false }

export interface ItemChange { id: number; name: string; kind: 'removed' | 'changed' | 'new'; what: string }
export interface RuneChange { name: string; kind: 'removed' | 'changed' | 'new'; what: string }
export interface Affected { plan: string; where: string; option: string; reason: string }

const same = (a: Item, b: Item) => a.name === b.name && a.cost === b.cost && a.text === b.text && JSON.stringify(a.stats) === JSON.stringify(b.stats) && a.from.join() === b.from.join()

export function itemChanges(oldI: Record<string, Item>, newI: Record<string, Item>): ItemChange[] {
  const out: ItemChange[] = []
  for (const [id, o] of Object.entries(oldI)) {
    const n = newI[id]
    if (!n) out.push({ id: +id, name: o.name, kind: 'removed', what: 'No longer in the shop data' })
    else if (!same(o, n)) out.push({ id: +id, name: n.name, kind: 'changed', what: o.cost !== n.cost ? `Price ${o.cost} to ${n.cost}` : 'Stats, parts or description changed' })
  }
  for (const [id, n] of Object.entries(newI)) if (!oldI[id]) out.push({ id: +id, name: n.name, kind: 'new', what: 'New item' })
  return out
}

export function runeChanges(oldT: RuneTree[], newT: RuneTree[]): RuneChange[] {
  const flat = (t: RuneTree[]) => new Map(t.flatMap((x) => x.rows.flat()).map((r) => [r.name, r.long || r.text]))
  const a = flat(oldT), b = flat(newT), out: RuneChange[] = []
  for (const [n, t] of a) { if (!b.has(n)) out.push({ name: n, kind: 'removed', what: 'No longer in the rune data' }); else if (b.get(n) !== t) out.push({ name: n, kind: 'changed', what: 'Description changed' }) }
  for (const n of b.keys()) if (!a.has(n)) out.push({ name: n, kind: 'new', what: 'New rune' })
  return out
}

export function affectedOptions(plans: Record<string, Plan>, items: ItemChange[], runes: RuneChange[]): Affected[] {
  const I = new Map(items.filter((c) => c.kind !== 'new').map((c) => [c.id, c]))
  const R = new Map(runes.filter((c) => c.kind !== 'new').map((c) => [c.name, c]))
  const out: Affected[] = []
  for (const [key, p] of Object.entries(plans)) {
    for (const m of MOMENTS) for (const o of p.moments[m]) for (const it of o.items) { const c = I.get(it.id); if (c) out.push({ plan: key, where: m, option: o.id, reason: `${c.name}: ${c.what}` }) }
    const sets = [...Object.entries(p.runes.types), ...Object.entries(p.runes.opponents)]
    for (const [where, s] of sets) for (const o of s.options) for (const r of [o.page.keystone, ...o.page.minors, ...o.page.seconds]) { const c = R.get(r); if (c) out.push({ plan: key, where: `runes:${where}`, option: o.id, reason: `${c.name}: ${c.what}` }) }
  }
  return out
}
