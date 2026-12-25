// Deterministic answers composed only from database rows (the ToolContext):
// prices with per-size overrides, exact colour × size stock with alternatives,
// colours, sizes, material, care, fit, the owner's size chart, comparisons,
// lists and store policies. Nothing here can state a fact the database lacks.
import { colorLabelEn, colorPhraseEn, matchColors, type ColorMention } from '@/lib/assistant/fashion'
import type { ChatAction } from '@/lib/assistant/types'
import { AVAILABILITY_LABELS, compareSizes, sizeLabel, variantAvailability } from '@/lib/catalog'
import { availabilityOf, type CatalogColor, type CatalogProduct, type CatalogVariant } from '@/lib/catalog-filter'
import type { Lang } from '@/lib/chat/lang'
import { formatMoney } from '@/lib/money'
import { POLICY_SLUGS } from '@/lib/settings'
import type { ToolContext } from './tools'
import type { PolicyTopic, Understood } from './understand'

export interface Focus {
  productId: string
  colorId?: string | null
  size?: string | null
  at: number
}

export interface Answer {
  text: string
  productIds: string[]
  actions: ChatAction[]
  suggestions: string[]
  events: string[]
  /** The product (and colour/size) this answer settled on, for follow-ups. */
  focus?: Focus | null
  /** A numbered list the next message can pick from ("2"). */
  candidates?: string[]
}

export const money = formatMoney
export const link = (p: { name: string; slug: string }) => `[${p.name}](/products/${p.slug})`
const quote = (p: { name: string }) => `«${p.name}»`

/** Answers are written in Mongolian unless the turn runs in English (tc.lang). */
const isEn = (tc: { lang?: Lang }) => tc.lang === 'en'
const tx = (tc: { lang?: Lang }, mn: string, en: string) => (tc.lang === 'en' ? en : mn)
/** A colour as shown to the customer: the catalogue name, with its English word in English replies. */
const cn = (tc: { lang?: Lang }, c: { name: string } | undefined) => (c ? (isEn(tc) ? colorLabelEn(c.name) : c.name) : '')
const EN_AVAILABILITY: Record<string, string> = { in_stock: 'In stock', low_stock: 'Low stock', out_of_stock: 'Sold out', unavailable: 'Not on sale' }
const availabilityLabel = (tc: { lang?: Lang }, a: keyof typeof AVAILABILITY_LABELS) => (isEn(tc) ? EN_AVAILABILITY[a].toLowerCase() : AVAILABILITY_LABELS[a].toLowerCase())
const sizeName = (tc: { lang?: Lang }, size: string) => (isEn(tc) && size === 'ONE SIZE' ? 'One size' : sizeLabel(size))

function priceRange(p: CatalogProduct): string {
  return p.minPrice === p.maxPrice ? money(p.minPrice) : `${money(p.minPrice)}–${money(p.maxPrice)}`
}

function colorOf(p: CatalogProduct, v: CatalogVariant): CatalogColor | undefined {
  return p.colors.find((c) => c.id === v.colorId)
}

const sellable = (v: CatalogVariant) => v.isActive && v.stock > 0

/** "5 ширхэг байна" / "цөөн үлдсэн (2 ширхэг)" / "дууссан" — exact counts only when the owner shows them. */
export function stockPhrase(tc: ToolContext, v: CatalogVariant): string {
  const a = variantAvailability(v)
  if (isEn(tc)) {
    if (a === 'unavailable') return 'not on sale'
    if (a === 'out_of_stock') return 'sold out'
    if (!tc.settings.showExactStock) return a === 'low_stock' ? 'only a few left' : 'in stock'
    return a === 'low_stock' ? `low stock (${v.stock} left)` : `${v.stock} in stock`
  }
  if (a === 'unavailable') return 'худалдаанд байхгүй'
  if (a === 'out_of_stock') return 'дууссан'
  if (!tc.settings.showExactStock) return a === 'low_stock' ? 'цөөн үлдсэн' : 'бэлэн байгаа'
  return a === 'low_stock' ? `цөөн үлдсэн (${v.stock} ширхэг)` : `${v.stock} ширхэг байна`
}

function shortStock(tc: ToolContext, v: CatalogVariant): string {
  if (isEn(tc)) {
    if (!sellable(v)) return 'sold out'
    return tc.settings.showExactStock ? `${v.stock} left` : variantAvailability(v) === 'low_stock' ? 'few left' : 'in stock'
  }
  if (!sellable(v)) return 'дууссан'
  return tc.settings.showExactStock ? `${v.stock} ш` : variantAvailability(v) === 'low_stock' ? 'цөөн' : 'бэлэн'
}

function variantsOf(p: CatalogProduct, colorId?: string | null, size?: string | null): CatalogVariant[] {
  return p.variants
    .filter((v) => (!colorId || v.colorId === colorId) && (!size || v.size === size))
    .sort((a, b) => compareSizes(a.size, b.size))
}

/** "M (4 ш), L (5 ш)" for one colour's sellable sizes. */
function sizesInStock(tc: ToolContext, p: CatalogProduct, colorId: string): string {
  return variantsOf(p, colorId)
    .filter(sellable)
    .map((v) => `${sizeName(tc, v.size)} (${shortStock(tc, v)})`)
    .join(', ')
}

function soldOutSizes(p: CatalogProduct, colorId: string): string[] {
  return variantsOf(p, colorId)
    .filter((v) => v.isActive && v.stock <= 0)
    .map((v) => sizeLabel(v.size))
}

function addToCartAction(tc: ToolContext, p: CatalogProduct, v: CatalogVariant, quantity = 1): ChatAction {
  const color = colorOf(p, v)
  return { type: 'add_to_cart', variantId: v.id, quantity, label: `${tx(tc, 'Сагсанд нэмэх', 'Add to cart')} · ${color?.name ?? ''} / ${sizeName(tc, v.size)}` }
}

const pageAction = (tc: ToolContext, p: CatalogProduct): ChatAction => ({ type: 'link', href: `/products/${p.slug}`, label: tx(tc, 'Барааны хуудас', 'Product page') })

// ---------------------------------------------------------------------------
// Which colour / size a message means for one product
// ---------------------------------------------------------------------------

export interface VariantQuery {
  colors: CatalogColor[]
  /** Colours the customer named that this product does not come in. */
  unknownColors: ColorMention[]
  sizes: string[]
  /** Sizes the customer named that this product does not come in. */
  unknownSizes: string[]
  /** Which dimension was carried over from the previous turn. */
  fromMemory: { color: boolean; size: boolean }
}

export function variantQuery(p: CatalogProduct, u: Understood, focus: Focus | null | undefined): VariantQuery {
  const match = matchColors(u.norm, p.colors)
  let colors = match.colors
  const unknownColors = colors.length === 0 ? match.asked : []
  let sizes = u.sizes.filter((s) => p.sizes.includes(s))
  const unknownSizes = u.sizes.filter((s) => !p.sizes.includes(s))
  if (sizes.length === 0 && unknownSizes.length === 0) {
    // "30 байгаа юу?" on jeans: a bare number that is one of this product's sizes.
    const numeric = u.numbers.filter((n) => p.sizes.includes(n))
    if (numeric.length === 1) sizes = numeric
  }
  const memory = focus && focus.productId === p.id ? focus : null
  const fromMemory = { color: false, size: false }
  // "Хар байгаа юу?" then "L размер?": the colour from the previous turn still applies (and vice versa).
  if (memory && colors.length === 0 && match.asked.length === 0 && memory.colorId && (sizes.length > 0 || u.topics.includes('stock'))) {
    const c = p.colors.find((x) => x.id === memory.colorId)
    if (c && sizes.length > 0) {
      colors = [c]
      fromMemory.color = true
    }
  }
  if (memory && sizes.length === 0 && unknownSizes.length === 0 && memory.size && colors.length > 0 && !fromMemory.color && p.sizes.includes(memory.size)) {
    sizes = [memory.size]
    fromMemory.size = true
  }
  if (p.sizes.length === 1 && sizes.length === 0) sizes = [p.sizes[0]]
  // One colour only: a size names the exact variant ("Шулуун жинс 32" is Хар хөх / 32).
  if (p.colors.length === 1 && colors.length === 0 && unknownColors.length === 0 && sizes.length > 0) colors = [p.colors[0]]
  return { colors, unknownColors, sizes, unknownSizes, fromMemory }
}

function focusFor(p: CatalogProduct, q: VariantQuery, now: number, previous?: Focus | null): Focus {
  const keep = previous && previous.productId === p.id ? previous : null
  return {
    productId: p.id,
    colorId: q.colors.length === 1 ? q.colors[0].id : (keep?.colorId ?? (p.colors.length === 1 ? p.colors[0].id : null)),
    size: q.sizes.length === 1 ? q.sizes[0] : (keep?.size ?? null),
    at: now,
  }
}

// ---------------------------------------------------------------------------
// Product answers
// ---------------------------------------------------------------------------

/** Exact colour × size availability, with alternatives when the asked variant is sold out. */
export function stockAnswer(tc: ToolContext, p: CatalogProduct, u: Understood, focus: Focus | null | undefined, now: number): Answer {
  const q = variantQuery(p, u, focus)
  const lines: string[] = []
  const actions: ChatAction[] = []
  const events = ['variant_check']
  const colorList = p.colors.map((c) => cn(tc, c)).join(', ')
  const en = isEn(tc)
  const sz = (s: string) => sizeName(tc, s)

  if (q.unknownSizes.length) {
    events.push('variant_unavailable')
    lines.push(
      en
        ? `${quote(p)} does not come in size ${q.unknownSizes.map(sz).join(', ')}. Sizes for this item: ${p.sizes.map(sz).join(', ')}.`
        : `${quote(p)} ${q.unknownSizes.map(sizeLabel).join(', ')} хэмжээгүй. Энэ барааны хэмжээ: ${p.sizes.map(sizeLabel).join(', ')}.`,
    )
  }
  if (q.unknownColors.length) {
    events.push('variant_unavailable')
    const asked = q.unknownColors.map((c) => (en ? colorPhraseEn(c.phrase) : c.phrase)).join(', ')
    lines.push(en ? `${quote(p)} does not come in ${asked}. Available colours: ${colorList}.` : `${quote(p)} ${asked} өнгөөр байхгүй. Байгаа өнгө: ${colorList}.`)
    const size = q.sizes.length === 1 ? q.sizes[0] : null
    for (const c of p.colors) {
      if (size) {
        const v = variantsOf(p, c.id, size)[0]
        if (v) lines.push(`- ${cn(tc, c)} / ${sz(size)}: ${stockPhrase(tc, v)}`)
      } else {
        const inStock = sizesInStock(tc, p, c.id)
        lines.push(`- ${cn(tc, c)}: ${inStock || tx(tc, 'одоогоор бүх хэмжээ дууссан', 'all sizes are sold out for now')}`)
      }
    }
  } else if (q.colors.length > 0 && q.sizes.length > 0) {
    const pairs = q.colors.flatMap((c) => q.sizes.map((s) => ({ c, s, v: variantsOf(p, c.id, s)[0] })))
    if (pairs.length === 1) {
      const { c, s, v } = pairs[0]
      const memoryNote = en
        ? q.fromMemory.color ? ' (in the colour you asked about before)' : q.fromMemory.size ? ' (in the size you asked about before)' : ''
        : q.fromMemory.color ? ' (өмнө асуусан өнгөөр)' : q.fromMemory.size ? ' (өмнө асуусан хэмжээгээр)' : ''
      if (v && sellable(v)) {
        lines.push(
          en
            ? `Yes, ${quote(p)} — ${cn(tc, c)} / ${sz(s)}${memoryNote}: ${stockPhrase(tc, v)}. Price ${money(v.price)}.`
            : `Тийм, ${quote(p)} — ${c.name} / ${sizeLabel(s)}${memoryNote}: ${stockPhrase(tc, v)}. Үнэ ${money(v.price)}.`,
        )
        actions.push(addToCartAction(tc, p, v))
      } else {
        events.push('variant_unavailable')
        lines.push(
          en
            ? `Sorry, ${quote(p)} — ${cn(tc, c)} / ${sz(s)}${memoryNote} is ${v ? stockPhrase(tc, v) : 'not offered in that combination'}.`
            : `Уучлаарай, ${quote(p)} — ${c.name} / ${sizeLabel(s)}${memoryNote} ${v ? stockPhrase(tc, v) : 'гэсэн хувилбар байхгүй'}.`,
        )
        const sameColor = variantsOf(p, c.id).filter((x) => sellable(x) && x.size !== s)
        const sameSize = variantsOf(p, null, s).filter((x) => sellable(x) && x.colorId !== c.id)
        if (sameColor.length) lines.push(en ? `Sizes available in ${cn(tc, c)}: ${sameColor.map((x) => `${sz(x.size)} (${shortStock(tc, x)})`).join(', ')}.` : `${c.name} өнгөөр байгаа хэмжээ: ${sameColor.map((x) => `${sizeLabel(x.size)} (${shortStock(tc, x)})`).join(', ')}.`)
        if (sameSize.length) lines.push(en ? `Size ${sz(s)} in other colours: ${sameSize.map((x) => `${cn(tc, colorOf(p, x))} (${shortStock(tc, x)})`).join(', ')}.` : `${sizeLabel(s)} хэмжээ бусад өнгөөр: ${sameSize.map((x) => `${colorOf(p, x)?.name} (${shortStock(tc, x)})`).join(', ')}.`)
        if (!sameColor.length && !sameSize.length) {
          const any = p.variants.filter(sellable)
          lines.push(
            any.length
              ? en
                ? `Other options in stock: ${any.slice(0, 6).map((x) => `${cn(tc, colorOf(p, x))} / ${sz(x.size)}`).join(', ')}.`
                : `Бусад бэлэн хувилбар: ${any.slice(0, 6).map((x) => `${colorOf(p, x)?.name} / ${sizeLabel(x.size)}`).join(', ')}.`
              : tx(tc, 'Энэ барааны бүх хувилбар одоогоор дууссан байна.', 'Every variant of this item is sold out for now.'),
          )
        }
      }
    } else {
      lines.push(`${quote(p)}:`)
      for (const { c, s, v } of pairs) lines.push(`- ${cn(tc, c)} / ${sz(s)}: ${v ? stockPhrase(tc, v) : tx(tc, 'хувилбар байхгүй', 'not offered')}`)
      const firstSellable = pairs.find((x) => x.v && sellable(x.v))
      if (firstSellable?.v) actions.push(addToCartAction(tc, p, firstSellable.v))
    }
  } else if (q.colors.length > 0) {
    lines.push(`${quote(p)}:`)
    for (const c of q.colors) {
      const inStock = sizesInStock(tc, p, c.id)
      const out = soldOutSizes(p, c.id)
      lines.push(
        en
          ? `- ${cn(tc, c)}: ${inStock ? `${inStock} in stock` : 'all sizes are sold out for now'}${inStock && out.length ? `; ${out.map(sz).join(', ')} sold out` : ''}`
          : `- ${c.name}: ${inStock ? `${inStock} байна` : 'одоогоор бүх хэмжээ дууссан'}${inStock && out.length ? `; ${out.join(', ')} дууссан` : ''}`,
      )
      if (!inStock) events.push('variant_unavailable')
    }
    if (q.colors.length === 1 && p.sizes.length > 1) lines.push(tx(tc, 'Ямар хэмжээ авах вэ? Хэмжээгээ бичвэл яг тэр хувилбарыг шалгая.', 'Which size would you like? Tell me the size and I will check that exact variant.'))
  } else if (q.sizes.length > 0) {
    const s = q.sizes[0]
    const rows = variantsOf(p, null, s)
    lines.push(en ? `${quote(p)} — size ${sz(s)}:` : `${quote(p)} — ${sizeLabel(s)} хэмжээ:`)
    for (const v of rows.sort((a, b) => p.colors.findIndex((c) => c.id === a.colorId) - p.colors.findIndex((c) => c.id === b.colorId))) {
      lines.push(`- ${cn(tc, colorOf(p, v))}: ${stockPhrase(tc, v)}`)
    }
    if (!rows.some(sellable)) {
      events.push('variant_unavailable')
      const near = p.variants.filter(sellable)
      if (near.length) lines.push(en ? `Other sizes in stock: ${[...new Set(near.map((x) => sz(x.size)))].join(', ')}.` : `Бусад бэлэн хэмжээ: ${[...new Set(near.map((x) => sizeLabel(x.size)))].join(', ')}.`)
    } else if (p.colors.length > 1) lines.push(tx(tc, 'Аль өнгийг авах вэ?', 'Which colour would you like?'))
    if (rows.length === 1 && sellable(rows[0])) actions.push(addToCartAction(tc, p, rows[0]))
  } else {
    lines.push(`${quote(p)} — ${availabilityLabel(tc, availabilityOf(p))}:`)
    for (const c of p.colors) {
      const inStock = sizesInStock(tc, p, c.id)
      lines.push(`- ${cn(tc, c)}: ${inStock || tx(tc, 'дууссан', 'sold out')}`)
    }
  }
  lines.push(`${tx(tc, 'Дэлгэрэнгүй', 'Details')}: ${link(p)}`)
  return {
    text: lines.join('\n'),
    productIds: [p.id],
    actions: [...actions, pageAction(tc, p)],
    suggestions:
      q.sizes.length === 0
        ? [tx(tc, 'Хэмжээний хүснэгт', 'Size chart'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')]
        : [tx(tc, 'Авъя', 'I will take it'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
    events,
    focus: focusFor(p, q, now, focus),
  }
}

/** " (туршилтын үнэ, үндсэн үнэ нь 219,000₮)" when the product sells at a test price. */
const testNote = (tc: ToolContext, p: CatalogProduct) => (p.normalPrice ? tx(tc, ` (туршилтын үнэ, үндсэн үнэ нь ${money(p.normalPrice)})`, ` (test price; normally ${money(p.normalPrice)})`) : '')

/** Price, with per-size prices when larger sizes cost more. */
export function priceAnswer(tc: ToolContext, p: CatalogProduct, u: Understood, focus: Focus | null | undefined, now: number): Answer {
  const q = variantQuery(p, u, focus)
  const active = p.variants.filter((v) => v.isActive)
  const sz = (s: string) => sizeName(tc, s)
  let text: string
  if (q.sizes.length === 1 && active.some((v) => v.size === q.sizes[0])) {
    const v = active.find((x) => x.size === q.sizes[0] && (q.colors.length !== 1 || x.colorId === q.colors[0].id)) ?? active.find((x) => x.size === q.sizes[0])!
    text = tx(tc, `${quote(p)} — ${sizeLabel(v.size)} хэмжээ: **${money(v.price)}**${testNote(tc, p)}.`, `${quote(p)} — size ${sz(v.size)}: **${money(v.price)}**${testNote(tc, p)}.`)
  } else if (p.minPrice === p.maxPrice) {
    text = `${quote(p)} — **${money(p.minPrice)}**${testNote(tc, p)}.`
  } else {
    const byPrice = new Map<number, string[]>()
    for (const v of active) {
      const list = byPrice.get(v.price) ?? []
      if (!list.includes(v.size)) list.push(v.size)
      byPrice.set(v.price, list)
    }
    const groups = [...byPrice.entries()].sort((a, b) => a[0] - b[0]).map(([price, sizes]) => `${sizes.sort(compareSizes).map(sz).join(', ')}: ${money(price)}`)
    text = `${quote(p)} — ${priceRange(p)}.\n${groups.map((g) => `- ${g}`).join('\n')}`
  }
  const colors = p.colors.map((c) => cn(tc, c)).join(', ')
  text += `\n${tx(tc, 'Өнгө', 'Colours')}: ${colors}. ${link(p)}`
  return {
    text,
    productIds: [p.id],
    actions: [pageAction(tc, p)],
    suggestions: [tx(tc, 'L размер байгаа юу?', 'Is size L available?'), tx(tc, 'Ямар өнгөтэй вэ?', 'What colours does it come in?')],
    events: ['product_answer'],
    focus: focusFor(p, q, now, focus),
  }
}

/** All colours with the sizes in stock — or the other colours than the one chosen. */
export function colorsAnswer(tc: ToolContext, p: CatalogProduct, u: Understood, focus: Focus | null | undefined, now: number, other = false): Answer {
  const current = focus?.productId === p.id ? focus.colorId : null
  const q = variantQuery(p, u, focus)
  const exclude = other ? (q.colors.length ? q.colors.map((c) => c.id) : current ? [current] : []) : []
  const shown = p.colors.filter((c) => !exclude.includes(c.id))
  const en = isEn(tc)
  const soldOutNow = tx(tc, 'одоогоор дууссан', 'sold out for now')
  let text: string
  if (shown.length === 0) {
    text = en ? `${quote(p)} only comes in ${p.colors.map((c) => cn(tc, c)).join(', ')}. There are no other colours for now.` : `${quote(p)} зөвхөн ${p.colors.map((c) => c.name).join(', ')} өнгөтэй. Өөр өнгө одоогоор байхгүй.`
  } else {
    const head = en
      ? other
        ? exclude.length
          ? `${quote(p)} in other colours:`
          : `${quote(p)} comes in ${p.colors.length} colour${p.colors.length === 1 ? '' : 's'}:`
        : `${quote(p)} comes in ${p.colors.length === 1 ? 'one colour' : `${p.colors.length} colours`}:`
      : other
        ? exclude.length
          ? `${quote(p)} өөр өнгө:`
          : `${quote(p)} ${p.colors.length} өнгөтэй:`
        : `${quote(p)} ${p.colors.length === 1 ? 'нэг өнгөтэй' : `${p.colors.length} өнгөтэй`}:`
    const rows = shown.map((c) => `- ${cn(tc, c)}: ${sizesInStock(tc, p, c.id) || soldOutNow}`)
    text = [p.colors.length === 1 && other ? tx(tc, `${quote(p)} зөвхөн ${p.colors[0].name} өнгөтэй.`, `${quote(p)} only comes in ${cn(tc, p.colors[0])}.`) : head, ...(p.colors.length === 1 && other ? [] : rows)].join('\n')
    if (p.colors.length === 1 && other) text += `\n- ${cn(tc, p.colors[0])}: ${sizesInStock(tc, p, p.colors[0].id) || soldOutNow}`
  }
  text += `\n${link(p)}`
  return {
    text,
    productIds: [p.id],
    actions: [pageAction(tc, p)],
    suggestions: [tx(tc, 'L размер байгаа юу?', 'Is size L available?'), tx(tc, 'Үнэ хэд вэ?', 'How much is it?')],
    events: ['product_answer'],
    focus: focusFor(p, q, now, focus),
  }
}

/** The sizes this product comes in, and which are in stock (for the chosen colour when there is one). */
export function sizesAnswer(tc: ToolContext, p: CatalogProduct, u: Understood, focus: Focus | null | undefined, now: number): Answer {
  const q = variantQuery(p, u, focus)
  const color = q.colors.length === 1 ? q.colors[0] : focus?.productId === p.id && focus.colorId ? p.colors.find((c) => c.id === focus.colorId) : undefined
  const lines = [tx(tc, `${quote(p)} хэмжээ: ${p.sizes.map(sizeLabel).join(', ')}.`, `${quote(p)} sizes: ${p.sizes.map((s) => sizeName(tc, s)).join(', ')}.`)]
  for (const c of color ? [color] : p.colors) {
    lines.push(`- ${cn(tc, c)}: ${sizesInStock(tc, p, c.id) || tx(tc, 'одоогоор дууссан', 'sold out for now')}`)
  }
  lines.push(tx(tc, `Хэмжээгээ сонгоход [хэмжээний хүснэгт](/size-guide) туслана. ${link(p)}`, `The [size chart](/size-guide) can help you choose. ${link(p)}`))
  return {
    text: lines.join('\n'),
    productIds: [p.id],
    actions: [pageAction(tc, p)],
    suggestions: [tx(tc, 'Аль размер авах вэ?', 'Which size should I take?'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
    events: ['product_answer'],
    focus: focusFor(p, q, now, focus),
  }
}

/** Material, care and fit exactly as published on the product. */
export function factsAnswer(tc: ToolContext, p: CatalogProduct, u: Understood, focus: Focus | null | undefined, now: number): Answer {
  const detail = tc.details.get(p.id)
  const lines: string[] = []
  const wants = (t: string) => u.topics.includes(t as never)
  const missing: string[] = []
  if (wants('material') || (!wants('care') && !wants('fit'))) lines.push(`**${tx(tc, 'Материал', 'Material')}:** ${p.material}`)
  if (wants('care')) {
    if (detail?.care) lines.push(`**${tx(tc, 'Арчилгаа', 'Care')}:** ${detail.care}`)
    else missing.push(tx(tc, 'арчилгааны заавар', 'care instructions'))
  }
  if (wants('fit')) {
    if (p.fit) lines.push(`**${tx(tc, 'Хэлбэр', 'Fit')}:** ${p.fit}`)
    else missing.push(tx(tc, 'хэлбэрийн мэдээлэл', 'fit information'))
  }
  if (wants('description')) {
    if (detail?.description) lines.push(detail.description)
  }
  if (missing.length) lines.push(tx(tc, `${missing.join(', ')} энэ бараанд оруулаагүй байна — таамаглаж хэлэхгүй. Ажилтнаас лавлаж болно.`, `The ${missing.join(' and ')} for this item has not been published, and I will not guess. You can ask a staff member.`))
  const q = variantQuery(p, u, focus)
  return {
    text: `${quote(p)}\n${lines.join('\n')}\n${link(p)}`,
    productIds: [p.id],
    actions: [pageAction(tc, p)],
    suggestions: [tx(tc, 'Аль размер авах вэ?', 'Which size should I take?'), tx(tc, 'Ямар өнгөтэй вэ?', 'What colours does it come in?')],
    events: missing.length ? ['product_answer', 'unanswered'] : ['product_answer'],
    focus: focusFor(p, q, now, focus),
  }
}

const BOTTOM_CATEGORIES = new Set(['trousers', 'jeans'])

/** Body measurements a customer may give, by the chart column they belong to. */
const BODY_MEASURES: { column: string; words: string }[] = [
  { column: 'Цээж', words: 'цээж|\\bchest|\\bbust' },
  { column: 'Бүсэлхий', words: 'бүсэлхий|бэлхүүс|\\bwaist' },
  { column: 'Ташаа', words: 'ташаа|\\bhips?\\b' },
  { column: 'Хөлийн урт', words: 'хөл|\\bfoot|\\bfeet' },
]

/**
 * "цээж 98 см", "98см цээжтэй", "бүсэлхий маань 78" → the customer's own body measurement for one
 * column of the owner's chart. Height and weight never count: the store has no rule for them.
 */
export function bodyMeasure(text: string, columns: string[]): { column: string; cm: number } | null {
  for (const m of BODY_MEASURES) {
    const column = columns.find((c) => c.startsWith(m.column))
    if (!column) continue
    // A decimal counts ("25.5 см хөлтэй"): shoe sizes are about 0.6 cm apart.
    const after = new RegExp(`(?:${m.words})\\S*\\s*(?:[^\\s\\d,.?!]+\\s+){0,2}(\\d{2,3}(?:[.,]\\d)?)\\s*(?:см|cm)?(?![\\d.,]*\\s*(?:кг|kg))`, 'iu')
    const before = new RegExp(`(\\d{2,3}(?:[.,]\\d)?)\\s*(?:см|cm)?\\s*(?:${m.words})`, 'iu')
    const hit = after.exec(text) ?? before.exec(text)
    if (hit) return { column, cm: Number(hit[1].replace(',', '.')) }
  }
  return null
}

function chartRange(value: string | undefined): { lo: number; hi: number } | null {
  const [lo, hi] = (value ?? '').split(/[–-]/).map((x) => Number(x.trim()))
  return Number.isFinite(lo) && lo > 0 ? { lo, hi: Number.isFinite(hi) && hi > 0 ? hi : lo } : null
}

/** "M" for chart row "30 / M"-style labels: every part of the label can name the product's size. */
function variantsForChartSize(p: CatalogProduct, rowSize: string): CatalogVariant[] {
  const names = rowSize.split('/').map((x) => x.trim().toUpperCase())
  return p.variants.filter((v) => v.isActive && names.includes(v.size.toUpperCase()))
}

/**
 * Which size to take: the owner's size chart and the product's published fit —
 * never a size picked from height and weight, which the store has no rule for. A body
 * measurement the customer gives (chest, waist, hips) is read against that chart.
 */
export function sizeAdviceAnswer(tc: ToolContext, p: CatalogProduct | null, text = ''): Answer {
  const en = isEn(tc)
  const tops = tc.sizeGuide.tops, bottoms = tc.sizeGuide.bottoms, shoes = tc.sizeGuide.shoes
  const measureOf = (g: typeof tops) => bodyMeasure(text, g.columns)
  const guide = p
    ? p.categorySlug === 'shoes' && shoes ? shoes : BOTTOM_CATEGORIES.has(p.categorySlug) ? bottoms : tops
    : shoes && measureOf(shoes) ? shoes : !measureOf(tops) && measureOf(bottoms) ? bottoms : tops
  const forShoes = guide === shoes
  // The owner's note is about how clothes fit; for shoes the product's own fit line says it.
  const note = forShoes ? '' : tc.sizeGuide.note
  const measure = text ? measureOf(guide) : null
  const oneSize = p && p.sizes.length === 1
  const lines: string[] = []
  const colEn = (col: string) => col.replace('Цээж', 'Chest').replace('Урт', 'Length').replace('Мөр', 'Shoulder').replace('Бүсэлхий', 'Waist').replace('Ташаа', 'Hips').replace('Хөлийн урт', 'Foot length').replace('(см)', '(cm)')
  const chartLink = tx(tc, 'Бүтэн хүснэгт: [хэмжээний хүснэгт](/size-guide). Эргэлзвэл «ажилтантай холбогдох» гэж бичээрэй — ажилтан тусална.', 'Full chart: [size chart](/size-guide). If you are unsure, write "talk to a person" and a staff member will help.')
  if (oneSize) {
    lines.push(tx(tc, `${quote(p!)} нэг хэмжээтэй (${sizeLabel(p!.sizes[0])}).`, `${quote(p!)} comes in one size only.`))
  } else if (measure) {
    const label = measure.column.replace(/\s*\(.*\)\s*$/, '')
    const labelText = en ? colEn(label).toLowerCase() : label
    const rows = guide.rows.filter((row) => {
      const r = chartRange(row[measure.column])
      return r !== null && measure.cm >= r.lo && measure.cm <= r.hi
    })
    if (p) lines.push(en ? `${quote(p)}${p.fit ? ` — fit: ${p.fit}.` : '.'}` : `${quote(p)}${p.fit ? ` — хэлбэр: ${p.fit}.` : '.'}`)
    if (rows.length === 1) {
      const row = rows[0]
      lines.push(en ? `A ${labelText} of ${measure.cm} cm is size ${row.size} in our chart (${labelText} ${row[measure.column]} cm).` : `${label} ${measure.cm} см бол манай хүснэгтээр ${row.size} хэмжээ (${label.toLowerCase()} ${row[measure.column]} см).`)
      const stock = p ? variantsForChartSize(p, row.size) : []
      if (stock.length) {
        lines.push(en ? `Size ${sizeName(tc, stock[0].size)} right now:` : `${sizeLabel(stock[0].size)} хэмжээ одоо:`)
        for (const v of stock) lines.push(`- ${cn(tc, colorOf(p!, v)) || tx(tc, 'Өнгө', 'Colour')}: ${stockPhrase(tc, v)}`)
      }
    } else if (rows.length > 1) {
      lines.push(
        en
          ? `A ${labelText} of ${measure.cm} cm falls between ${rows.map((row) => `${row.size} (${row[measure.column]} cm)`).join(' and ')} in our chart.`
          : `${label} ${measure.cm} см нь ${rows.map((row) => `${row.size} (${row[measure.column]} см)`).join(' ба ')} хэмжээний заагт байна.`,
      )
      if (note) lines.push(en ? 'If you are between two sizes, take the smaller size for a relaxed fit and the larger one for a close fit.' : note)
    } else {
      lines.push(
        en
          ? `A ${labelText} of ${measure.cm} cm is outside our size chart (${guide.rows.map((row) => row.size).join(', ')}) — please ask a staff member.`
          : `${label} ${measure.cm} см манай хэмжээний хүснэгтэд (${guide.rows.map((row) => row.size).join(', ')}) багтахгүй байна — ажилтнаас тодруулаарай.`,
      )
    }
    lines.push(chartLink)
  } else {
    if (p) lines.push(en ? `${quote(p)}${p.fit ? ` — fit: ${p.fit}.` : '.'}` : `${quote(p)}${p.fit ? ` — хэлбэр: ${p.fit}.` : '.'}`)
    lines.push(
      forShoes
        ? tx(tc, 'Хөлийнхөө уртыг өсгийнөөс хамгийн урт хурууны үзүүр хүртэл хэмжээд хүснэгттэй харьцуулаарай:', 'Measure your foot from the heel to the tip of the longest toe and compare it with the chart:')
        : tx(tc, 'Өндөр, жингээр хэмжээ сонгох баталгаатай дүрэм манайд байхгүй тул таамаглаж хэлэхгүй. Биеийн хэмжээгээ хүснэгттэй харьцуулаарай:', 'We have no reliable rule for choosing a size from height and weight, so I will not guess. Please compare your body measurements with the chart:'),
    )
    lines.push(`${[tx(tc, 'Хэмжээ', 'Size'), ...guide.columns.map((c) => (en ? colEn(c) : c))].join(' · ')}`)
    for (const row of guide.rows) lines.push(`- ${row.size}: ${guide.columns.map((c) => row[c]).join(' · ')}`)
    if (note) lines.push(en ? 'If you are between two sizes, take the smaller size for a relaxed fit and the larger one for a close fit.' : note)
    lines.push(chartLink)
  }
  return {
    text: lines.join('\n'),
    productIds: p ? [p.id] : [],
    actions: [{ type: 'link', href: '/size-guide', label: tx(tc, 'Хэмжээний хүснэгт', 'Size chart') }],
    suggestions: oneSize ? [tx(tc, 'Үнэ хэд вэ?', 'How much is it?')] : [tx(tc, 'Ажилтантай холбогдох', 'Talk to a person'), tx(tc, 'Хэмжээ солих нөхцөл', 'Can I exchange the size?')],
    events: ['size_guide'],
  }
}

export function imagesAnswer(p: CatalogProduct, tc: { lang?: Lang } = {}): Answer {
  return {
    text: tx(tc, `${quote(p)}-ийн зургийг барааны хуудаснаас өнгө тус бүрээр харна: ${link(p)}`, `You can see photos of ${quote(p)} in every colour on its product page: ${link(p)}`),
    productIds: [p.id],
    actions: [pageAction(tc as ToolContext, p)],
    suggestions: [tx(tc, 'Ямар өнгөтэй вэ?', 'What colours does it come in?')],
    events: ['product_answer'],
  }
}

/** Side-by-side facts; no general fabric knowledge is added. */
export function compareAnswer(tc: ToolContext, products: CatalogProduct[]): Answer {
  const rows = products.slice(0, 4).map((p) => {
    const sizes = [...new Set(p.variants.filter(sellable).map((v) => sizeName(tc, v.size)))].sort(compareSizes)
    return isEn(tc)
      ? `**${p.name}** — ${priceRange(p)}\n- Material: ${p.material}\n- Fit: ${p.fit ?? 'not published'}\n- Colours: ${p.colors.map((c) => cn(tc, c)).join(', ')}\n- Sizes in stock: ${sizes.join(', ') || 'none'}`
      : `**${p.name}** — ${priceRange(p)}\n- Материал: ${p.material}\n- Хэлбэр: ${p.fit ?? 'оруулаагүй'}\n- Өнгө: ${p.colors.map((c) => c.name).join(', ')}\n- Бэлэн хэмжээ: ${sizes.join(', ') || 'үлдэгдэлгүй'}`
  })
  return {
    text: `${tx(tc, 'Дэлгүүрийн мэдээллээр харьцуулбал', 'Comparing them using the store information')}:\n\n${rows.join('\n\n')}`,
    productIds: products.slice(0, 4).map((p) => p.id),
    actions: [],
    suggestions: [tx(tc, 'Аль размер авах вэ?', 'Which size should I take?'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
    events: ['comparison'],
    candidates: products.slice(0, 4).map((p) => p.id),
  }
}

/** A numbered list the next message can pick from ("2", "хоёрдугаар"). */
export function listAnswer(tc: ToolContext, products: CatalogProduct[], heading: string, more?: { total: number; href: string }): Answer {
  const shown = products.slice(0, 6)
  const lines = shown.map((p, i) => {
    const colors = p.colors.map((c) => cn(tc, c)).join(', ')
    return `${i + 1}) ${link(p)} — ${priceRange(p)} · ${colors} · ${availabilityLabel(tc, availabilityOf(p))}`
  })
  const total = more?.total ?? products.length
  const tail = total > shown.length ? tx(tc, `\n…нийт ${total}. Бүгдийг [дэлгүүрээс](${more?.href ?? '/shop'}) үзээрэй.`, `\n…${total} in total. See them all in the [shop](${more?.href ?? '/shop'}).`) : ''
  // A list of shoes gets a shoe size in the example ("40"), clothes a letter size ("L").
  const exampleSize = shown.length > 0 && shown.every((p) => p.categorySlug === 'shoes') ? '40' : 'L'
  return {
    text: `${heading}\n${lines.join('\n')}${tail}\n${tx(tc, `Дугаараар нь сонгоод асуугаарай (жишээ: «2 ${exampleSize} размер байгаа юу?»).`, `Pick one by its number and ask about it (for example: "2 - is size ${exampleSize} available?").`)}`,
    productIds: shown.map((p) => p.id),
    actions: [],
    suggestions: shown[0] ? [tx(tc, `${shown[0].name} үнэ хэд вэ?`, `How much is ${shown[0].name}?`), tx(tc, 'Эдгээрийн ялгаа юу вэ?', 'What is the difference between them?')] : [],
    events: ['search'],
    candidates: shown.map((p) => p.id),
  }
}

// ---------------------------------------------------------------------------
// Policies
// ---------------------------------------------------------------------------

function paragraphs(text: string): string[] {
  return text.split(/\n\n+/).map((p) => p.trim()).filter(Boolean)
}

const policyLink = (key: keyof typeof POLICY_SLUGS, title: string) => `[${title}](/help/${POLICY_SLUGS[key]})`

const SHIPPING_NAMES_EN: Record<string, string> = {
  'ub-standard': 'Ulaanbaatar — standard delivery',
  'ub-express': 'Ulaanbaatar — express delivery',
  countryside: 'Countryside — by intercity transport',
}
const SHIPPING_ETA_EN: Record<string, string> = { 'Ажлын 1–2 өдөр': '1–2 business days', 'Тухайн өдөр': 'same day', '2–5 хоног': '2–5 days' }

function shippingLines(tc: ToolContext, withEta: boolean): string[] {
  const en = isEn(tc)
  return tc.shipping.map((m) => {
    const name = (en ? (SHIPPING_NAMES_EN[m.code] ?? m.name) : m.name).replace(' — ', ', ')
    const eta = en ? (SHIPPING_ETA_EN[m.eta] ?? m.eta) : m.eta
    const fee = m.fee === 0 ? tx(tc, 'үнэгүй', 'free') : money(m.fee)
    const free = m.freeThreshold ? tx(tc, ` (${money(m.freeThreshold)}-өөс дээш захиалгад үнэгүй)`, ` (free for orders over ${money(m.freeThreshold)})`) : ''
    return withEta ? `- **${name}**: ${eta}; ${fee}${free}` : `- **${name}**: ${fee}${free}, ${eta}`
  })
}

const POLICY_TITLES_EN: Record<string, string> = { delivery: 'Delivery', returns: 'Returns', exchange: 'Size exchange', ordering: 'How to order', payment: 'Payment', privacy: 'Privacy' }
/** English summaries of the policy pages (the pages themselves are written in Mongolian). */
const POLICY_EN: Record<'returns' | 'exchange' | 'payment' | 'privacy', string[]> = {
  returns: [
    'You can return an item within 14 days of receiving it.',
    'It must be unworn, unwashed, with its tags attached and in its original packaging.',
    'Underwear, socks and other hygiene items cannot be returned.',
    'After we inspect the return, the refund is paid within 3 business days. The customer pays for return shipping, unless the item arrived damaged.',
    'Demo note: these are example terms; this portfolio demo store makes no real sales.',
  ],
  exchange: [
    'If the size does not fit, you can exchange it once for another size within 14 days, free of charge (in Ulaanbaatar).',
    'Check whether the size you want is in stock with this assistant or on the product page, where stock is shown per size and colour.',
    'If the size you want is sold out, you can swap for another colour or item, or take a refund.',
    'Use the size chart on the product page to choose your size.',
  ],
  payment: [
    'QPay: after the order is created, a QPay invoice appears and you pay by scanning it in your banking app.',
    'Pay on delivery: pay in cash or by card when you receive the goods.',
    'Demo note: goods cost 50–500₮ here. The payment page says plainly whether the payment is a sample or real, and you can always go on without paying.',
  ],
  privacy: [
    'The name, phone number and address you enter in an order are used only to fulfil that order.',
    'Demo note: this is a portfolio demo. You do not need to enter real personal details — please use a made-up name and address. Demo orders are visible only in your own browser.',
  ],
}

export function policyAnswer(tc: ToolContext, topic: PolicyTopic): Answer {
  const base = { productIds: [] as string[], actions: [] as ChatAction[], events: [`policy:${topic}`] }
  const en = isEn(tc)
  const demo = (key: 'delivery' | 'payment' | 'returns') =>
    en
      ? ({ delivery: 'Demo note: this is a portfolio demo store, so nothing is really delivered.', payment: 'Demo note: the payment page says plainly whether the payment is a sample or real, and you can go on without paying.', returns: '' } as const)[key]
      : paragraphs(tc.policies[key].body).find((p) => /^(?:Демо|Жишээ)/.test(p)) ?? ''
  const title = (key: keyof typeof POLICY_SLUGS) => (en ? (POLICY_TITLES_EN[key] ?? tc.policies[key].title) : tc.policies[key].title)
  const more = tx(tc, 'Дэлгэрэнгүй', 'Details')
  switch (topic) {
    case 'delivery_time':
      return {
        ...base,
        text: [tx(tc, 'Хүргэлтийн хугацаа:', 'Delivery times:'), ...shippingLines(tc, true), tx(tc, 'Захиалга баталгаажмагц хүргэлтийн цагийг тохирно.', 'Once the order is confirmed, we agree the delivery time with you.'), demo('delivery'), `${more}: ${policyLink('delivery', title('delivery'))}`].filter(Boolean).join('\n'),
        suggestions: [tx(tc, 'Хүргэлтийн үнэ хэд вэ?', 'How much does delivery cost?'), tx(tc, 'Яаж захиалах вэ?', 'How do I order?')],
      }
    case 'delivery': {
      const rest = en ? [] : paragraphs(tc.policies.delivery.body).filter((p) => !/^(Улаанбаатар хот|Шуурхай|Орон нутаг)/.test(p))
      return {
        ...base,
        text: [`**${title('delivery')}**`, ...shippingLines(tc, false), '', ...(en ? ['Once the order is confirmed, our staff contact you to agree the delivery time, and you get a notification when it is on its way.', demo('delivery')] : rest), `${more}: ${policyLink('delivery', title('delivery'))}`].join('\n'),
        suggestions: [tx(tc, 'Буцаах нөхцөл ямар вэ?', 'What is the return policy?'), tx(tc, 'Яаж захиалах вэ?', 'How do I order?')],
      }
    }
    case 'returns':
    case 'exchange':
    case 'payment':
    case 'privacy': {
      const policy = tc.policies[topic]
      return {
        ...base,
        text: [`**${title(topic)}**`, ...(en ? POLICY_EN[topic] : paragraphs(policy.body).slice(0, 5)), `${more}: ${policyLink(topic, title(topic))}`].join('\n\n'),
        suggestions:
          topic === 'exchange'
            ? [tx(tc, 'L размер байгаа юу?', 'Is size L available?'), tx(tc, 'Буцаах нөхцөл ямар вэ?', 'What is the return policy?')]
            : [tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?'), tx(tc, 'Яаж захиалах вэ?', 'How do I order?')],
      }
    }
    case 'ordering': {
      const steps = paragraphs(tc.policies.ordering.body).filter((p) => /^\d\./.test(p))
      const stepsEn = [
        '1. Choose a product and pick the colour and size. Stock for the chosen variant is shown right away.',
        '2. Press "Add to cart" and check the quantity in your cart.',
        '3. At checkout, enter your name, phone number and delivery address.',
        '4. Choose how to pay: QPay or pay on delivery.',
        '5. Once the order is confirmed, follow its status with the order number.',
      ]
      return {
        ...base,
        text: [
          tx(tc, '**Хоёр аргаар захиална:**', '**There are two ways to order:**'),
          tx(tc, '**1. Сайтаар:**', '**1. On the website:**'),
          ...(en ? stepsEn : steps),
          tx(tc, '**2. Энд чатаар:** барааныхаа нэр, өнгө, хэмжээг бичээд «авъя» гэж бичээрэй. Би үлдэгдлийг шалгаж, үнийг тооцоолоод, баталгаажуулсны дараа захиалгыг үүсгэнэ.', '**2. Here in the chat:** write the product name, colour and size, then "I will take it". I check the stock, work out the price and create the order after you confirm.'),
          demo('payment'),
        ]
          .filter(Boolean)
          .join('\n'),
        suggestions: [tx(tc, 'Хар hoodie L авъя', 'I will take the black hoodie in L'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
      }
    }
    case 'tracking':
      return {
        ...base,
        text: en
          ? [
              'To check the progress of your order:',
              '- The [My orders](/orders) page lists the orders made in this browser with their status.',
              '- Each order page shows the progress step by step: pending → confirmed → preparing → out for delivery → delivered.',
              '- Or write the order number (MN-…) and the phone number you gave with the order here, and I will tell you the status.',
            ].join('\n')
          : [
              'Захиалгынхаа явцыг шалгах:',
              '- [Миний захиалга](/orders) хуудсанд энэ хөтчөөр хийсэн захиалгууд төлөвтэйгөө харагдана.',
              '- Захиалгын хуудсанд явц нь алхам алхмаар харагдана: хүлээгдэж буй → баталгаажсан → бэлтгэж буй → хүргэлтэд гарсан → хүргэгдсэн.',
              '- Эсвэл энд захиалгын дугаар (MN-…) болон захиалгад өгсөн утасны дугаараа бичвэл төлөвийг хэлье.',
            ].join('\n'),
        actions: [{ type: 'link', href: '/orders', label: tx(tc, 'Миний захиалга', 'My orders') }],
        suggestions: [],
      }
    case 'change_order': {
      const change = en ? 'You can change the size or address of an order before it goes out for delivery: give the order number to this assistant or by email. An order that is already out for delivery is handled under the return and exchange rules.' : paragraphs(tc.policies.ordering.body).find((p) => p.startsWith('Захиалгаа өөрчлөх'))
      return {
        ...base,
        text: [change ?? `${policyLink('ordering', title('ordering'))}-оос үзнэ үү.`, tx(tc, 'Өөрчлөлтийг ажилтан хийнэ: «ажилтантай холбогдох» гэж бичвэл энэ яриаг ажилтанд шилжүүлнэ.', 'A staff member makes the change: write "talk to a person" and this chat is handed over to them.')].join('\n\n'),
        suggestions: [tx(tc, 'Ажилтантай холбогдох', 'Talk to a person')],
      }
    }
    case 'size_guide':
      return { ...sizeAdviceAnswer(tc, null), events: ['size_guide'] }
    case 'contact':
      return {
        ...base,
        text: en
          ? `This is a portfolio demo store, so there is no real phone, address or shop. Example contact email: **${tc.info.contactEmail}** (${tc.info.contactHours}). If you need a person, write "talk to a person" and this chat is handed over to staff.`
          : `Энэ бол жишээ дэлгүүр тул жинхэнэ утас, хаяг, салбар байхгүй. Жишээ и-мэйл: **${tc.info.contactEmail}** (${tc.info.contactHours}). Хүн хэрэгтэй бол «ажилтантай холбогдох» гэж бичээрэй — яриаг ажилтанд шилжүүлнэ.`,
        suggestions: [tx(tc, 'Ажилтантай холбогдох', 'Talk to a person'), tx(tc, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
      }
    case 'about':
      return {
        ...base,
        text: en
          ? `${tc.info.storeName} is a fictional clothing brand made for the Ursgal Digital portfolio — not a registered company. The products, prices and stock are sample data, but the shop catalogue, ordering and inventory system really work. Try an order at the test prices.`
          : `${tc.info.storeName} бол Ursgal Digital-ын хийсэн жишээ дэлгүүр, жинхэнэ компани биш. Бараа, үнэ нь зохиомол ч захиалга, үлдэгдэл, админ нь үнэхээр ажилладаг. Туршилтын үнээр захиалаад үзээрэй.`,
        suggestions: [tx(tc, 'Ямар бараа байна?', 'What do you sell?'), tx(tc, 'Яаж захиалах вэ?', 'How do I order?')],
      }
  }
}
