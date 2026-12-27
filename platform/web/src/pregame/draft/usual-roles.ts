// @ts-nocheck
// From pre-game-guide, used with its author's permission. Kept as it was, so fixes there can be copied over.
// Where champions are usually played, written from general knowledge and not measured.
// Used only to fill in roles when there is no draft data. The page lets you change every role.
import { ROLES, type Role } from '../engine/types.ts'

const LISTS: Record<Role, string> = {
  top: 'Aatrox Ambessa Camille Chogath Darius DrMundo Fiora Gangplank Garen Gnar Gwen Heimerdinger Illaoi Irelia Jax Jayce KSante Kayle Kennen Kled Malphite Mordekaiser Nasus Olaf Ornn Quinn Renekton Riven Rumble Sett Shen Singed Sion Teemo Trundle Tryndamere Urgot Volibear Warwick Yorick Zaahen',
  jungle: 'Amumu Belveth Briar Diana Ekko Elise Evelynn Fiddlesticks Graves Hecarim Ivern JarvanIV Karthus Kayn Khazix Kindred LeeSin Lillia MasterYi MonkeyKing Naafiri Nidalee Nocturne Nunu Pantheon Poppy Rammus RekSai Rengar Sejuani Shaco Shyvana Skarner Taliyah Talon Udyr Vi Viego XinZhao Zac',
  mid: 'Ahri Akali Akshan Anivia Annie AurelionSol Aurora Azir Cassiopeia Fizz Galio Gragas Hwei Kassadin Katarina Leblanc Lissandra Malzahar Orianna Qiyana Ryze Sylas Syndra TwistedFate Veigar Vex Viktor Vladimir Yasuo Yone Zed Zoe',
  adc: 'Aphelios Ashe Caitlyn Corki Draven Ezreal Jhin Jinx Kaisa Kalista KogMaw Lucian MissFortune Nilah Samira Sivir Smolder Tristana Twitch Varus Vayne Xayah Yunara Zeri Ziggs',
  support: 'Alistar Bard Blitzcrank Brand Braum Janna Karma Leona Lulu Lux Maokai Mel Milio Morgana Nami Nautilus Neeko Pyke Rakan Rell Renata Senna Seraphine Sona Soraka Swain TahmKench Taric Thresh Velkoz Xerath Yuumi Zilean Zyra',
}
export const USUAL_ROLE: Record<string, Role> = Object.fromEntries(ROLES.flatMap((r) => LISTS[r].split(' ').map((c) => [c, r])))
