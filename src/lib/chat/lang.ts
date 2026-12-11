// Which language to answer in. MANAN answers Mongolian by default; a customer who
// writes English (for example Meta's App Review team) gets English everywhere.
//
// The decision is made per message from the words used, and kept for the rest of
// the conversation (`previous`) until the customer clearly switches:
// - any Cyrillic word that outweighs the English words → Mongolian;
// - Latin text counts English words (what, price, size, do you…) against Mongolian
//   written in Latin letters (une hed ve, bga yu, razmer…): the larger side wins;
// - a message with no signal (a size "L", a product name, a number) keeps the previous language.
import { normText } from './text'

export type Lang = 'mn' | 'en'

/** Everyday English words a shopper uses; none of them is a Mongolian word in Latin letters. */
const ENGLISH = new Set(
  (
    'a an the is are was were am be been do does did you your yours have has had can could would will shall should may might i me my our us it its this that these those there here ' +
    'what which who whom whose how why when where whether if or and but not no ' +
    'price prices pricing cost costs much many size sizes colour colours color colors available availability stock left sold out delivery deliver shipping ship shipped ' +
    'order orders ordering buy buying purchase want wants need looking show tell about with without for from to of in on at by any some anything something ' +
    'black white grey gray blue red green brown beige yellow pink cream navy olive cheap cheapest expensive discount sale new ' +
    'men women mens womens mans woman man ladies gift winter summer warm cold material fabric made care wash fit fits small large medium big ' +
    'talk speak person human staff agent real someone support service help contact call reply answer representative manager ' +
    'return returns refund exchange payment pay paid card cash tracking track status number address phone name ' +
    'sweater jumper shirt shirts trousers pants jeans jacket coat shoes boots sneakers scarf bag belt cardigan ' +
    'days day hours long soon free fee fees cart checkout store shop product products catalogue catalog ' +
    'cancel'
  ).split(/\s+/),
)

/** Latin words that look Mongolian to the text bridge but are ordinary English. */
const NOT_MONGOLIAN = new Set(['be', 'end', 'card', 'manager', 'bot', 'chatbot', 'chat', 'ig', 'sh', 'ali', 'deer', 'sags', 'oor'])

/** Latin-letter Mongolian the text bridge does not map (greetings, particles). */
const MONGOLIAN_LATIN = new Set(['we', 'haana', 'hezee', 'ogmoor', 'hurgeh', 'baigaa', 'zahialga', 'ungu', 'hurgelt', 'sain', 'sn', 'sainuu', 'bayrlalaa', 'bairlalaa', 'bayrlaa', 'bayarlalaa', 'yaj', 'yamar', 'ymar', 'hed', 'une', 'bna', 'bnuu', 'bn', 'bga', 'bgaa', 'baina', 'razmer', 'ugui', 'tiim', 'zaa', 'humuus', 'hun', 'hurgelt', 'zahialya', 'avya', 'avii', 'bolno', 'bolomj', 've', 'vee', 'yu', 'uu', 'bdag', 'baidag', 'hemjee', 'ungu', 'unge', 'tsamts', 'umd', 'ene', 'ter'])

const tokensOf = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/'s$/, '').replace(/^'+|'+$/g, ''))

const hasCyrillic = (w: string) => /[Ѐ-ӿ]/.test(w)
const hasLatin = (w: string) => /[a-z]/.test(w)

/** The counts behind the decision (exported so tests can see why a message went one way). */
export function languageSignals(text: string): { english: number; mongolianLatin: number; cyrillic: number } {
  let english = 0
  let mongolianLatin = 0
  let cyrillic = 0
  for (const w of tokensOf(text)) {
    if (hasCyrillic(w)) {
      cyrillic += 1
      continue
    }
    if (!hasLatin(w)) continue
    if (ENGLISH.has(w)) {
      english += 1
      continue
    }
    if (NOT_MONGOLIAN.has(w)) continue
    if (MONGOLIAN_LATIN.has(w) || hasCyrillic(normText(w))) mongolianLatin += 1
  }
  return { english, mongolianLatin, cyrillic }
}

/**
 * The language to answer `text` in. `previous` is the conversation's language so far;
 * it decides when the message itself gives no signal (or an exact tie).
 */
export function detectLang(text: string, previous?: Lang | null): Lang {
  const { english, mongolianLatin, cyrillic } = languageSignals(text)
  // Cyrillic words that outweigh the English ones: Mongolian ("Хар hoodie L байгаа юу").
  if (cyrillic > 0 && cyrillic >= english) return 'mn'
  if (english > mongolianLatin) return 'en'
  if (mongolianLatin > english) return 'mn'
  return previous ?? 'mn'
}

/** The wording in the customer's language. */
export const pickLang = <T>(lang: Lang | undefined, mn: T, en: T): T => (lang === 'en' ? en : mn)
