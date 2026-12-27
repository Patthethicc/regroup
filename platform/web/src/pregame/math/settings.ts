// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// The model's numbers, from data/model.json. The formulas are in this folder; what each number means, where it came from and
// how sure it is are in that file. A new patch or data set changes the file, not the code (see docs/REFRESH.md).
import file from '../../data/model.json' with { type: 'json' }

export interface Setting { value: unknown; error?: number | number[]; unit: string; how: string; refit?: string; plain: string; from: string }
const values = file.values as Record<string, Setting>
type Values = typeof file.values
type Loose<T> = T extends number ? number : T extends readonly (infer U)[] ? Loose<U>[] : T
export const K = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.value])) as { [N in keyof Values]: Loose<Values[N]['value']> }
/** One standard error of a fitted number. */
export const errorOf = (name: keyof Values): number => { const e = values[name].error; if (typeof e !== 'number') throw new Error(`data/model.json: ${name} has no error`); return e }
export const TESTED: typeof file.tested & { note?: string } = file.tested
