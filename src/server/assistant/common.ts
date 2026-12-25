// Everyday questions every shop gets that are not about one product: bargaining, a bank
// account number, a VAT receipt, a job, paying in parts. Without this file they fell through to
// "not found", or worse, matched a product by one word («ажлын байр» → a work boot). The answers
// say what this sample shop really does; prices come from the catalogue, never from here.
import { TAG_LABELS } from '@/lib/catalog'
import type { CatalogProduct } from '@/lib/catalog-filter'
import { link, money, type Answer } from './answers'
import { plainAnswer } from './plain'
import type { ToolContext } from './tools'

const BARGAIN =
  /(?:хөнгөл(?:ө|т)|hungul|hongol(?:olt|ult)|буул(?:га|гуул)|үнэ\S*\s+(?:\S+\s+)?буу(?:х|на|ж|р)|(?:^|\s)хямд(?:руул|рал|арна|арч|рах)|купон|промо\s*код|\bbuulg|\bbuuh\s+uu|\bhyamdr|\bdiscount|\bcoupon|\bcheaper\b)/iu
const TRANSFER = /(?:(?:^|\s)данс(?:\s|$|ны|аар|аа|руу|ан|\?)|шилжүүл(?:ж|ье|эх|ээд|ий)|(?:^|\s)dans(?:aar|aa|nii|iin|ny|ruu)?(?=\s|$|\?)|shiljuul|bank\s+(?:transfer|account))/iu
const RECEIPT = /(?:баримт|barimt|нөат|\bnuat\b|\bvat\b)/iu
const JOB = /(?:ажлын\s+байр|ажилд\s+(?:байр|хүн\s+ав|ав|ор(?:ох|мо|ъё|ж|но))|(?:худалдагч|ажилтан|ажилчин)\s+(?:ав|хайж)|анкет|hudaldagch\s+av|ajiltan\s+av|\bvacanc|\bhiring\b|\bjob\b)/iu
const INSTALMENTS = /(?:лизинг|зээл(?:ээр|ээ|ж|ийн|эх|\s|$)|хува(?:аж|ан)\s+төл|хэсэгчл|lizing|leasing|\bzeel(?:eer|j)?\b|store\s*pay|сторпэй|instal)/iu

/** An everyday question that is not about one product; null when the message is not one. */
export function commonAnswer(tc: ToolContext, probe: string): Answer | null {
  const en = (tc as { lang?: string }).lang === 'en'
  const answer = (topic: string, mn: string[], enText: string[], suggestions?: string[]): Answer => ({
    text: (en ? enText : mn).join('\n'),
    productIds: [],
    actions: [],
    suggestions: suggestions ?? (en ? ['How do I order?', 'What do you sell?'] : ['Яаж захиалах вэ?', 'Ямар бараа байна?']),
    events: [`common:${topic}`],
  })
  const plain = plainAnswer(tc, probe, sizesOf)
  if (plain) return plain
  if (JOB.test(probe)) {
    return answer(
      'job',
      ['Одоогоор ажилтан авахгүй байгаа. Энэ бол жишээ дэлгүүр.', 'Бараа, захиалгын талаар асуух зүйл байвал бичээрэй.'],
      ['We are not hiring: this is a sample shop.', 'You can ask me about the products and ordering.'],
    )
  }
  if (INSTALMENTS.test(probe)) {
    return answer(
      'instalments',
      ['Лизинг, зээлээр төлөх боломж одоогоор байхгүй.', 'QPay-ээр эсвэл бараагаа авахдаа бэлнээр, картаар төлнө.'],
      ['Paying in parts is not available.', 'You can pay with QPay, or in cash or by card on delivery.'],
    )
  }
  if (RECEIPT.test(probe)) {
    return answer(
      'receipt',
      ['Энэ бол жишээ дэлгүүр тул и-баримт гаргахгүй.', 'Захиалгын дугаар, дүн нь захиалгын хуудсанд үлдэнэ.'],
      ['This is a sample shop, so it does not issue VAT receipts.', 'The order number and the amount stay on the order page.'],
    )
  }
  if (BARGAIN.test(probe)) {
    const cheapest = [...tc.catalog].sort((a, b) => a.minPrice - b.minPrice)[0]
    const top = Math.max(...tc.catalog.map((p) => p.maxPrice))
    return answer(
      'bargain',
      [
        'Үнэ тогтмол, чатаар буулгах боломжгүй.',
        ...(cheapest ? [`Одоо туршилтын үнэтэй: бүх бараа ${money(cheapest.minPrice)}–${money(top)}.`, `Хамгийн хямд нь ${link(cheapest)}, ${money(cheapest.minPrice)}.`] : []),
      ],
      [
        'Prices are fixed, so I cannot lower them in the chat.',
        ...(cheapest ? [`Everything is at a test price now: ${money(cheapest.minPrice)} to ${money(top)}.`, `The cheapest is ${link(cheapest)} at ${money(cheapest.minPrice)}.`] : []),
      ],
      en ? ['Which is the cheapest?', 'How do I order?'] : ['Хамгийн хямд нь аль вэ?', 'Яаж захиалах вэ?'],
    )
  }
  if (TRANSFER.test(probe)) {
    return answer(
      'transfer',
      ['Данс руу шилжүүлж авдаггүй.', 'Захиалга хийхэд QPay-ийн төлбөрийн хуудас гарна, банкныхаа апп-аар төлнө. Эсвэл бараагаа авахдаа төлж болно.'],
      ['We do not take transfers to an account.', 'When you order, a QPay page opens and you pay in your bank app. You can also pay on delivery.'],
    )
  }
  return null
}

// --- Lengths, water, and the sizes a group is sold in ----------------------------------------

const SHORT = /(?:^|\s)(?:богино|богинохон|bogino)(?=\s|$)/iu
const LONG = /(?:^|\s)(?:урт|urt)(?=\s|$)(?!\s+(?:нь|ni|хэд|hed|хэр|ямар))/iu
const describe = (tc: ToolContext, p: CatalogProduct) => `${p.name} ${p.shortDescription ?? ''} ${tc.details.get(p.id)?.description ?? ''}`.toLowerCase()

/** "Богино даашинз": the products whose own description says so. Null when no length was asked. */
export function askedLength(tc: ToolContext, norm: string, products: CatalogProduct[]): { word: string; products: CatalogProduct[] } | null {
  const word = SHORT.test(norm) ? 'богино' : LONG.test(norm) ? 'урт' : null
  if (!word || products.length === 0) return null
  // The word right before the kind ("богино даашинз"), not "урт ханцуй" or "богино ханцуй".
  const kind = word === 'урт' ? /(?:^|\s)урт(?=\s|,|$)(?!\s+ханцуй)/u : /(?:^|\s)богино(?=\s|,|$)(?!\s+ханцуй)/u
  return { word, products: products.filter((p) => kind.test(describe(tc, p))) }
}

const WATER = /(?:ус(?:анд|нд)?\s+(?:нэвт|орох|ордог|оруул|тэсвэр|даах)|борооны|us\s+(?:nevt|oroh|ordog))/iu
/** "Ботинк ус нэвтэрдэг үү?": what the descriptions say, and nothing more. */
export function waterAnswer(tc: ToolContext, probe: string, products: CatalogProduct[]): Answer | null {
  if (!WATER.test(probe) || products.length === 0 || (tc as { lang?: string }).lang === 'en') return null
  const proof = products.filter((p) => /ус\s+(?:нэвтр|нэвтэр)\S*гүй/iu.test(`${describe(tc, p)} ${p.material}`))
  const lines = proof.length
    ? [`Ус нэвтрүүлэхгүй гэж тайлбарласан нь: ${proof.map((p) => `${link(p)} — ${money(p.minPrice)}`).join(', ')}.`]
    : [products.length === 1 ? `${link(products[0])}: ус нэвтрүүлэхгүй гэж тайлбарт нь бичээгүй.` : 'Ус нэвтрүүлэхгүй гэж тайлбарласан загвар алга.']
  if (proof.length && proof.length < products.length) lines.push('Бусдынх нь тайлбарт ингэж бичээгүй.')
  return {
    text: lines.join('\n'),
    productIds: (proof.length ? proof : products).slice(0, 4).map((p) => p.id),
    actions: [],
    suggestions: ['Хүргэлт хэд хоног вэ?'],
    events: ['product_answer'],
    candidates: proof.length > 1 ? proof.map((p) => p.id) : undefined,
  }
}

const LETTERS = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL']
const rank = (s: string) => (LETTERS.includes(s) ? LETTERS.indexOf(s) : 100 + (Number.parseFloat(s) || 900))
/** Every size a group of products is sold in, small to large, runs shortened: "XS, S, M" or "26–45". */
export function sizesOf(products: CatalogProduct[]): string[] {
  const all = [...new Set(products.flatMap((p) => p.sizes))].filter((s) => /^(?:X*S|M|X*L|\d+)$/.test(s)).sort((a, b) => rank(a) - rank(b))
  const letters = all.filter((s) => LETTERS.includes(s))
  const runs: [number, number][] = []
  for (const n of all.filter((s) => !LETTERS.includes(s)).map(Number)) {
    const last = runs.at(-1)
    if (last && n === last[1] + 1) last[1] = n
    else runs.push([n, n])
  }
  return [...letters, ...runs.flatMap(([a, b]) => (a === b ? [String(a)] : b === a + 1 ? [String(a), String(b)] : [`${a}–${b}`]))]
}

const MADE_FROM: Record<string, string> = { wool: 'ноосон', cashmere: 'ноолууран', leather: 'арьсан', linen: 'маалинган' }
/** "өвөлд тохирох", "арьсан": the tags of a search in the words of its heading. */
export function tagWords(tags: string[]): string {
  const uses = tags.filter((t) => !MADE_FROM[t]).map((t) => TAG_LABELS[t].toLowerCase())
  return [uses.length ? `${uses.join(', ')} тохирох` : '', ...tags.filter((t) => MADE_FROM[t]).map((t) => MADE_FROM[t])].filter(Boolean).join(' ')
}
