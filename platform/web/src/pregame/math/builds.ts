// Rune pages and buying paths need build statistics we don't have, so that part of pre-game-guide isn't here yet.
// advisor.ts only calls this when it is given such statistics.
export type OrderFile = never
export type ProItemsFile = never
export const createBuilds = () => null
