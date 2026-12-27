import type { Review } from './api.ts'

const W = 1080, H = 1350, EDGE = 72
const INK = '#ecebe8', SOFT = '#a3a4a8', LINE = '#2c2e32', OURS = '#6aa9f7', THEIRS = '#ff9d8e', PAGE = '#101113'
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

const picture = (patch: string, champion: string) => new Promise<HTMLImageElement | null>((done) => {
  const i = new Image()
  i.crossOrigin = 'anonymous' // otherwise the browser won't let the finished picture be saved
  i.onload = () => done(i); i.onerror = () => done(null)
  i.src = `https://ddragon.leagueoflegends.com/cdn/${patch}.1/img/champion/${champion === 'FiddleSticks' ? 'Fiddlesticks' : champion}.png`
})

/** One picture of a game for a group chat. Drawn on the device, so nothing leaves it until it is shared. */
export async function poster(data: Review, group: string): Promise<Blob> {
  const paper = document.createElement('canvas'); paper.width = W; paper.height = H
  const c = paper.getContext('2d')!
  const [faces] = await Promise.all([Promise.all([...data.players, ...data.opponents].map((p) => picture(data.patch, p.champion))), document.fonts.load('700 120px "Barlow Condensed"')])
  const text = (s: string, x: number, y: number, font: string, colour = INK, align: CanvasTextAlign = 'left', room?: number) => { c.font = font; c.fillStyle = colour; c.textAlign = align; c.fillText(s, x, y, room) }
  const BODY = 'system-ui, sans-serif', TITLE = '"Barlow Condensed", sans-serif'
  c.fillStyle = PAGE; c.fillRect(0, 0, W, H)
  text(data.headline, EDGE, 170, `700 128px ${TITLE}`, INK, 'left', W - 2 * EDGE)
  text(`${group}, ${new Date(data.played_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, ${data.score[0]!.us} to ${data.score[0]!.them} kills`, EDGE, 226, `32px ${BODY}`, SOFT, 'left', W - 2 * EDGE)

  // Your team is round, opponents are square, as everywhere in the app.
  faces.forEach((face, i) => {
    const theirs = i > 4, size = 84, x = theirs ? W - EDGE - size - (9 - i) * 92 : EDGE + i * 92, y = 270
    c.save(); c.beginPath()
    if (theirs) c.rect(x, y, size, size); else c.arc(x + size / 2, y + size / 2, size / 2, 0, 7)
    c.save(); c.clip(); if (face) c.drawImage(face, x, y, size, size); c.restore()
    c.lineWidth = 5; c.strokeStyle = theirs ? THEIRS : OURS; c.stroke(); c.restore()
    const name = data.players[i]?.member
    if (name) text(name, x + size / 2, y + size + 32, `22px ${BODY}`, SOFT, 'center', 88)
  })

  const top = 460, bottom = 790, left = EDGE + 70, right = W - EDGE, last = data.chance.length - 1
  const x = (m: number) => left + ((right - left) * m) / last, y = (v: number) => bottom - ((bottom - top) * v) / 100
  for (const v of [100, 50, 0]) { c.strokeStyle = LINE; c.lineWidth = 2; c.beginPath(); c.moveTo(left, y(v)); c.lineTo(right, y(v)); c.stroke(); text(`${v}%`, left - 14, y(v) + 8, `24px ${BODY}`, SOFT, 'right') }
  const line = (a: number, b: number, colour: string, width: number) => { c.strokeStyle = colour; c.lineWidth = width; c.lineJoin = c.lineCap = 'round'; c.beginPath(); for (let m = a; m <= b; m++) c.lineTo(x(m), y(data.chance[m]!)); c.stroke() }
  line(0, last, SOFT, 5)
  const mark = (n: number, good: boolean, mx: number, my: number) => { c.fillStyle = good ? OURS : THEIRS; c.fillRect(mx - 20, my - 20, 40, 40); text(String(n), mx, my + 10, `700 28px ${BODY}`, PAGE, 'center') }
  data.swings.forEach((s) => line(s.from, s.to, s.good ? OURS : THEIRS, 9))
  data.swings.forEach((s, i) => { const m = Math.round((s.from + s.to) / 2), v = data.chance[m]!; mark(i + 1, s.good, Math.min(right - 20, x((s.from + s.to) / 2)), y(v) + (v > 50 ? 48 : -48)) })
  text('Win chance, from how often pro teams win from the same position', left, bottom + 44, `24px ${BODY}`, SOFT)

  data.swings.forEach((s, i) => {
    const row = 900 + i * 76
    mark(i + 1, s.good, EDGE + 20, row)
    text(`${clock(s.at)}  ${s.title}`, EDGE + 64, row + 11, `600 32px ${BODY}`, INK, 'left', W - 2 * EDGE - 220)
    text(`${s.before}% to ${s.after}%`, right, row + 11, `32px ${BODY}`, SOFT, 'right')
  })
  text('Made with Regroup, which isn\'t endorsed by Riot Games.', EDGE, H - 40, `22px ${BODY}`, SOFT)
  return new Promise((done, fail) => paper.toBlob((b) => b ? done(b) : fail(new Error('The picture couldn\'t be made. Try again.')), 'image/png'))
}

/** Phones get their share sheet, so the picture can go straight to a chat. Other devices download it. */
export async function savePicture(blob: Blob, name: string) {
  const file = new File([blob], name, { type: 'image/png' })
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }) } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob); link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
