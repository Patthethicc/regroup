// Dark unless this person has chosen light on this device. The colours are in style.css.
export type Theme = 'dark' | 'light'
const KEY = 'theme'

export function applyTheme(theme: Theme = localStorage.getItem(KEY) === 'light' ? 'light' : 'dark') {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#12151b')
}
export const currentTheme = (): Theme => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
export function chooseTheme(theme: Theme) { localStorage.setItem(KEY, theme); applyTheme(theme) }
