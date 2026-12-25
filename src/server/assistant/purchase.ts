// Purchase intent and the chat order draft — the clothing adaptation of the
// Lorentz purchase flow (commerce/purchase.ts at 69e4110).
//
// "Хар hoodie L авъя" starts a purchase: the product (named, picked from the
// last list, or the one in focus), its exact colour and size and the quantity
// are settled, stock is checked, and the customer gets a server-priced offer
// with an "add to cart" button. "Энд захиалъя" continues in the chat: name and
// phone, delivery address, then a full summary the customer must confirm with
// "тийм" before the order is created — once, through the store's own checkout
// core. Totals always come from the database, never from the customer or a
// model, and nothing is ever described as paid.
//
// Pure: state in, reply and state patch out. The order and cart services are injected.
import { sizeLabel } from '@/lib/catalog'
import type { CatalogProduct, CatalogVariant } from '@/lib/catalog-filter'
import type { ChatAction } from '@/lib/assistant/types'
import type { HandoffReason } from '@/lib/chat/handover'
import { parseName, parsePhone, parseNumberedChoice } from '@/lib/chat/intents'
import { reservationPolicy, reservationWindowText } from '@/lib/chat/reservation'
import type { Lang } from '@/lib/chat/lang'
import { shippingFeeFor } from '@/lib/money'
import { formatPhone } from '@/lib/phone'
import { SAMPLE_SHOP_LINE, TEST_PERSON } from '@/lib/test-shop'
import { PROVINCES, UB_DISTRICTS } from '@/lib/regions'
import { colorLabelEn, colorPhraseEn } from '@/lib/assistant/fashion'
import { link, money, variantQuery, type Answer, type Focus } from './answers'
import type { ToolContext } from './tools'
import type { Understood } from './understand'

/** One-tap answers for the two questions a chat order asks, so nothing has to be typed. */
const TEST_CONTACT = `Болд ${TEST_PERSON.phone}`
const TEST_ADDRESS = `${TEST_PERSON.district} дүүрэг, ${TEST_PERSON.khoroo}-р хороо, 12-р байр, 34 тоот`

export const DRAFT_TTL_MS = 30 * 60 * 1000

const SHIPPING_NAME_EN: Record<string, string> = {
  'ub-standard': 'Ulaanbaatar — standard delivery',
  'ub-express': 'Ulaanbaatar — express delivery',
  countryside: 'Countryside — by intercity transport',
}
const SHIPPING_ETA_EN: Record<string, string> = { 'Ажлын 1–2 өдөр': '1–2 business days', 'Тухайн өдөр': 'same day', '2–5 хоног': '2–5 days' }

export interface OrderDraft {
  /** Stable for the life of the draft: the order's idempotency key is built from it. */
  id: string
  step: 'product' | 'variant' | 'offer' | 'contact' | 'address' | 'confirm'
  productId?: string
  colorId?: string | null
  size?: string | null
  quantity: number
  name?: string
  phone?: string
  shipping?: string
  district?: string
  address?: string
  /** The total shown in the summary; a price change in between is caught at creation. */
  expectedTotal?: number
  createdAt: number
  updatedAt: number
}

export interface ChatOrderRequest {
  conversationId: string
  draftId: string
  variantId: string
  quantity: number
  name: string
  phone: string
  shippingMethod: string
  district: string
  address: string
  expectedTotal: number
}

export interface ChatOrderResult {
  number: string
  total: number
  subtotal: number
  shippingFee: number
  expiresAt: string | null
  reservationMinutes: number
  /** The same draft was already ordered: this is that order, not a new one. */
  duplicate?: boolean
  /** Admin test chat: nothing was created. */
  simulated?: boolean
}

export type PlaceChatOrder = (request: ChatOrderRequest) => Promise<ChatOrderResult>
export type AddToCart = (variantId: string, quantity: number) => Promise<{ itemCount: number; simulated?: boolean }>

export interface PurchaseInput {
  u: Understood
  tc: ToolContext
  draft: OrderDraft | null
  focus: Focus | null
  /** The product the message itself resolved (named or picked from the last list). */
  product: CatalogProduct | null
  /** Several products fit the words ("жинс"): ask which instead of guessing. */
  ambiguous: CatalogProduct[]
  conversationId: string
  now: number
  randomId: () => string
  placeOrder: PlaceChatOrder | null
  addToCart: AddToCart | null
}

export interface PurchaseOutcome extends Answer {
  intent: string
  draft: OrderDraft | null
  handoff?: HandoffReason
  orderNumber?: string
  cartChanged?: boolean
}

// ---------------------------------------------------------------------------

export function readDraft(value: unknown, now: number): OrderDraft | null {
  const d = value as OrderDraft | null | undefined
  if (!d || typeof d !== 'object' || typeof d.step !== 'string' || typeof d.id !== 'string') return null
  if (!Number.isFinite(d.updatedAt) || now - d.updatedAt > DRAFT_TTL_MS) return null
  return { ...d, quantity: Number.isInteger(d.quantity) && d.quantity > 0 ? d.quantity : 1 }
}

function variantOf(p: CatalogProduct, colorId?: string | null, size?: string | null): CatalogVariant | undefined {
  return p.variants.find((v) => v.colorId === colorId && v.size === size)
}
const colorName = (p: CatalogProduct, colorId?: string | null, lang?: Lang) => {
  const name = p.colors.find((c) => c.id === colorId)?.name ?? ''
  return lang === 'en' && name ? colorLabelEn(name) : name
}
/** Wording in the turn's language (Mongolian unless the customer writes English). */
const tx = (input: { tc: { lang?: Lang } }, mn: string, en: string) => (input.tc.lang === 'en' ? en : mn)
const sizeText = (input: { tc: { lang?: Lang } }, size: string) => (input.tc.lang === 'en' && size === 'ONE SIZE' ? 'One size' : sizeLabel(size))
const sellable = (v: CatalogVariant | undefined): boolean => !!v && v.isActive && v.stock > 0

function outcome(partial: Partial<PurchaseOutcome> & { text: string; intent: string; draft: OrderDraft | null }): PurchaseOutcome {
  return { productIds: [], actions: [], suggestions: [], events: [], ...partial }
}

function variantLabel(p: CatalogProduct, d: OrderDraft, lang?: Lang): string {
  return `${p.name} — ${colorName(p, d.colorId, lang)} / ${lang === 'en' && d.size === 'ONE SIZE' ? 'One size' : sizeLabel(d.size ?? '')}`
}

function focusOf(p: CatalogProduct, d: OrderDraft, now: number): Focus {
  return { productId: p.id, colorId: d.colorId ?? null, size: d.size ?? null, at: now }
}

/** Ask for whichever of colour and size is still missing, listing what is in stock. */
function askVariant(input: PurchaseInput, p: CatalogProduct, d: OrderDraft, preface?: string): PurchaseOutcome {
  const lines: string[] = preface ? [preface] : []
  if (!d.colorId && p.colors.length > 1) {
    lines.push(tx(input, `${link(p)} — ямар өнгөөр авах вэ?`, `${link(p)} — which colour would you like?`))
    for (const [i, c] of p.colors.entries()) {
      const sizes = p.variants.filter((v) => v.colorId === c.id && sellable(v)).map((v) => sizeText(input, v.size))
      lines.push(`${i + 1}) ${colorName(p, c.id, input.tc.lang)}: ${sizes.join(', ') || tx(input, 'дууссан', 'sold out')}`)
    }
  } else {
    const colorId = d.colorId ?? p.colors[0]?.id
    const cname = colorName(p, colorId, input.tc.lang)
    lines.push(tx(input, `${link(p)}${cname ? ` (${cname})` : ''} — ямар размер авах вэ?`, `${link(p)}${cname ? ` (${cname})` : ''} — which size would you like?`))
    for (const v of p.variants.filter((x) => x.colorId === colorId)) {
      lines.push(`- ${sizeText(input, v.size)}: ${sellable(v) ? (input.tc.settings.showExactStock ? tx(input, `${v.stock} ширхэг`, `${v.stock} in stock`) : tx(input, 'бэлэн', 'in stock')) : tx(input, 'дууссан', 'sold out')}`)
    }
  }
  return outcome({
    text: lines.join('\n'),
    intent: 'purchase',
    draft: { ...d, step: 'variant', colorId: d.colorId ?? (p.colors.length === 1 ? p.colors[0].id : null), updatedAt: input.now },
    productIds: [p.id],
    events: [],
    focus: focusOf(p, d, input.now),
  })
}

/** The colour/size the message names for this product (colour by name or hue, size by label). */
function pickVariant(input: PurchaseInput, p: CatalogProduct, d: OrderDraft): { colorId: string | null; size: string | null; unknown: string | null; unknownEn: string | null } {
  const q = variantQuery(p, input.u, input.focus)
  // What the conversation already settled ("Хар / L … авъя") counts unless the message changes it.
  const memory = input.focus?.productId === p.id ? input.focus : null
  let colorId = q.colors.length === 1 ? q.colors[0].id : (d.colorId ?? (q.unknownColors.length ? null : (memory?.colorId ?? null)))
  let size = q.sizes.length === 1 ? q.sizes[0] : (d.size ?? (q.unknownSizes.length ? null : (memory?.size ?? null)))
  // A numbered pick answers the question that was asked (colour first, then size).
  const pick = input.u.numbered
  if (pick && q.colors.length === 0 && q.sizes.length === 0) {
    if (!colorId && p.colors.length > 1 && p.colors[pick.index]) colorId = p.colors[pick.index].id
    else if (colorId && !size) {
      const sizes = p.variants.filter((v) => v.colorId === colorId).map((v) => v.size)
      if (sizes[pick.index]) size = sizes[pick.index]
    }
  }
  if (!colorId && p.colors.length === 1) colorId = p.colors[0].id
  if (!size && p.sizes.length === 1) size = p.sizes[0]
  const unknown = q.unknownColors.length ? `${q.unknownColors.map((c) => c.phrase).join(', ')} өнгө` : q.unknownSizes.length ? `${q.unknownSizes.map(sizeLabel).join(', ')} хэмжээ` : null
  const unknownEn = q.unknownColors.length ? `${q.unknownColors.map((c) => colorPhraseEn(c.phrase)).join(', ')} colour` : q.unknownSizes.length ? `size ${q.unknownSizes.map(sizeLabel).join(', ')}` : null
  return { colorId, size, unknown, unknownEn }
}

/** Offer for an exact variant: stock checked, server-priced, with the cart button and the chat-order option. */
function offer(input: PurchaseInput, p: CatalogProduct, d: OrderDraft, events: string[]): PurchaseOutcome {
  const v = variantOf(p, d.colorId, d.size)
  const cap = reservationPolicy(input.tc.settings).maxQuantityPerItem
  if (!v || !sellable(v)) {
    const others = p.variants.filter((x) => sellable(x) && x.id !== v?.id)
    const lang = input.tc.lang
    const sameColor = others.filter((x) => x.colorId === d.colorId).map((x) => sizeText(input, x.size))
    const sameSize = others.filter((x) => x.size === d.size).map((x) => colorName(p, x.colorId, lang))
    const lines = [tx(input, `Уучлаарай, ${variantLabel(p, d)} ${v ? 'дууссан' : 'гэсэн хувилбар байхгүй'} байна.`, `Sorry, ${variantLabel(p, d, lang)} is ${v ? 'sold out' : 'not offered in that combination'}.`)]
    if (sameColor.length) lines.push(tx(input, `${colorName(p, d.colorId)} өнгөөр байгаа: ${sameColor.join(', ')}.`, `Available in ${colorName(p, d.colorId, lang)}: ${sameColor.join(', ')}.`))
    if (sameSize.length) lines.push(tx(input, `${sizeLabel(d.size ?? '')} хэмжээ бусад өнгөөр: ${sameSize.join(', ')}.`, `Size ${sizeText(input, d.size ?? '')} in other colours: ${sameSize.join(', ')}.`))
    if (!others.length) lines.push(tx(input, 'Энэ барааны бүх хувилбар одоогоор дууссан. Өөр бараа санал болгох уу?', 'Every variant of this item is sold out for now. Would you like me to suggest another product?'))
    else lines.push(tx(input, 'Аль хувилбарыг авах вэ?', 'Which variant would you like?'))
    return outcome({
      text: lines.join('\n'),
      intent: 'purchase',
      draft: others.length ? { ...d, step: 'variant', size: sameColor.length ? null : d.size, colorId: sameColor.length ? d.colorId : null, updatedAt: input.now } : null,
      productIds: [p.id],
      events: [...events, 'variant_unavailable'],
      focus: focusOf(p, d, input.now),
    })
  }
  if (d.quantity > v.stock) {
    return outcome({
      text: tx(input, `${variantLabel(p, d)}: үлдэгдэл ${v.stock} ширхэг байна. Хэдэн ширхэг авах вэ? (хамгийн ихдээ ${Math.min(v.stock, cap)})`, `${variantLabel(p, d, input.tc.lang)}: ${v.stock} in stock. How many would you like? (at most ${Math.min(v.stock, cap)})`),
      intent: 'purchase',
      draft: { ...d, step: 'offer', updatedAt: input.now },
      productIds: [p.id],
      events,
      focus: focusOf(p, d, input.now),
    })
  }
  const subtotal = v.price * d.quantity
  const standard = input.tc.shipping.find((m) => m.region === 'ub' && !isExpress(m)) ?? input.tc.shipping[0]
  const fee = standard ? shippingFeeFor(subtotal, standard) : 0
  // "Хар M байгаа юу?" while buying: say it is there, with the count, before the offer.
  const lang = input.tc.lang
  const shipName = standard ? (lang === 'en' ? (SHIPPING_NAME_EN[standard.code] ?? standard.name) : standard.name) : ''
  const lines = [
    input.u.topics.includes('stock') ? tx(input, `Тийм, ${variantLabel(p, d)}: ${v.stock} ширхэг байна.`, `Yes, ${variantLabel(p, d, lang)}: ${v.stock} in stock.`) : `**${variantLabel(p, d, lang)}**`,
    tx(input, `${d.quantity} ширхэг × ${money(v.price)} = **${money(subtotal)}**`, `${d.quantity} × ${money(v.price)} = **${money(subtotal)}**`),
    standard
      ? tx(
          input,
          `Хүргэлт: ${standard.name.replace(' — ', ', ')} ${fee === 0 ? 'үнэгүй' : money(fee)}${standard.freeThreshold && fee > 0 ? ` (${money(standard.freeThreshold)}-өөс дээш бол үнэгүй)` : ''}.`,
          `Delivery: ${shipName} ${fee === 0 ? 'free' : money(fee)}${standard.freeThreshold && fee > 0 ? ` (free for orders over ${money(standard.freeThreshold)})` : ''}.`,
        )
      : '',
    tx(input, 'Доорх товчоор сагсандаа нэмээд сайтаар захиалж болно.', 'Use the link below to add it to your cart and order on the website.'),
    input.tc.settings.chatOrdersEnabled ? tx(input, 'Эсвэл энд чатаар захиалах бол «энд захиалъя» гэж бичнэ үү.', 'Or, to order here in the chat, write "order here".') : '',
  ].filter(Boolean)
  const actions: ChatAction[] = [
    { type: 'add_to_cart', variantId: v.id, quantity: d.quantity, label: `${tx(input, 'Сагсанд нэмэх', 'Add to cart')} · ${colorName(p, d.colorId, lang)} / ${sizeText(input, v.size)}` },
    { type: 'link', href: `/products/${p.slug}`, label: tx(input, 'Барааны хуудас', 'Product page') },
  ]
  return outcome({
    text: lines.join('\n'),
    intent: 'purchase',
    draft: { ...d, step: 'offer', updatedAt: input.now },
    productIds: [p.id],
    actions,
    suggestions: input.tc.settings.chatOrdersEnabled ? [tx(input, 'Энд захиалъя', 'Order here'), tx(input, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')] : [tx(input, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
    events: [...events, 'offer'],
    focus: focusOf(p, d, input.now),
  })
}

async function addToCartNow(input: PurchaseInput, p: CatalogProduct, d: OrderDraft): Promise<PurchaseOutcome> {
  const v = variantOf(p, d.colorId, d.size)
  if (!v || !sellable(v) || d.quantity > v.stock || !input.addToCart) return offer(input, p, d, [])
  try {
    const result = await input.addToCart(v.id, d.quantity)
    return outcome({
      text: [
        tx(input, `Сагсанд нэмлээ: **${variantLabel(p, d)}** × ${d.quantity}${result.simulated ? ' (туршилтын чат — сагс өөрчлөгдөөгүй)' : ''}.`, `Added to your cart: **${variantLabel(p, d, input.tc.lang)}** × ${d.quantity}${result.simulated ? ' (test chat — the cart was not changed)' : ''}.`),
        tx(input, `Сагсанд нийт ${result.itemCount} бараа байна. Захиалахдаа [сагс](/cart) руу орж «Захиалах» дарна уу.`, `You now have ${result.itemCount} item${result.itemCount === 1 ? '' : 's'} in your cart. To order, open your [cart](/cart) and press "Checkout".`),
      ].join('\n'),
      intent: 'added_to_cart',
      draft: null,
      productIds: [p.id],
      actions: [
        { type: 'link', href: '/cart', label: tx(input, 'Сагс үзэх', 'View cart') },
        { type: 'link', href: '/checkout', label: tx(input, 'Захиалах', 'Checkout') },
      ],
      suggestions: [tx(input, 'Хүргэлт хэд хоног вэ?', 'How many days is delivery?')],
      events: ['added_to_cart'],
      focus: focusOf(p, d, input.now),
      cartChanged: !result.simulated,
    })
  } catch (err) {
    const message = err instanceof Error && err.message && input.tc.lang !== 'en' ? err.message : tx(input, 'Сагсанд нэмж чадсангүй.', 'I could not add it to the cart.')
    return outcome({ text: tx(input, `${message} Өөр хэмжээ, өнгө сонгох уу?`, `${message} Would you like to pick another size or colour?`), intent: 'purchase', draft: { ...d, step: 'variant', updatedAt: input.now }, productIds: [p.id], events: ['add_to_cart_failed'] })
  }
}

function contactPrompt(input: PurchaseInput, p: CatalogProduct, d: OrderDraft): PurchaseOutcome {
  if (!input.tc.settings.chatOrdersEnabled || !input.placeOrder) {
    return { ...offer(input, p, d, []), text: tx(input, 'Чатаар захиалга одоогоор хаалттай. Доорх товчоор сагсандаа нэмээд сайтаар захиална уу.', 'Ordering in the chat is closed for now. Use the link below to add it to your cart and order on the website.') }
  }
  return outcome({
    text: tx(input, `За, энд захиалъя. Нэр, утасны дугаараа бичнэ үү.\n${SAMPLE_SHOP_LINE} Доорх туршилтын нэрийг дарсан ч болно.`, 'Okay, let us order here. Please write your name and phone number.\nThis is a sample shop: the goods are not real and nothing is delivered. You can also tap the test name below.'),
    suggestions: [TEST_CONTACT],
    intent: 'chat_order',
    draft: { ...d, step: 'contact', updatedAt: input.now },
    productIds: [p.id],
    events: ['chat_order_started'],
  })
}

const addressPrompt = (input: PurchaseInput) =>
  tx(
    input,
    'Хүргэлтийн хаягаа бичнэ үү: дүүрэг, хороо, байр, орц, тоот (орон нутаг бол аймаг, сум, хаяг). Шуурхай хүргэлт хүсвэл «шуурхай» гэж нэмээрэй.',
    'Please write your delivery address: district, khoroo, building, entrance, door number (for the countryside: aimag, soum, address). Add "express" if you want express delivery.',
  )

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const LATIN_DISTRICTS: [RegExp, string][] = [
  [/bayanzurh|bayanzurkh|\bbzd\b/i, 'Баянзүрх'], [/bayangol|\bbgd\b/i, 'Баянгол'], [/songino|\bshd\b/i, 'Сонгинохайрхан'], [/suhbaatar|sukhbaatar|\bsbd\b/i, 'Сүхбаатар'],
  [/han\s*-?\s*uul|khan\s*-?\s*uul|\bhud\b/i, 'Хан-Уул'], [/chingeltei|\bchd\b/i, 'Чингэлтэй'], [/nalaih|nalaikh/i, 'Налайх'], [/baganuur/i, 'Багануур'], [/bagahangai/i, 'Багахангай'],
]

/** A Ulaanbaatar district or a province named in free text. */
export function parseArea(text: string): { region: 'ub' | 'countryside'; area: string } | null {
  const flat = squash(text)
  const rural = /аймаг|орон\s*нутаг|aimag|oron\s*nutag|(?:^|\s)сум(?:\s|$)/iu.test(text)
  if (!rural) {
    for (const d of UB_DISTRICTS) if (flat.includes(squash(d))) return { region: 'ub', area: d }
    for (const [re, d] of LATIN_DISTRICTS) if (re.test(text)) return { region: 'ub', area: d }
  }
  for (const p of PROVINCES) if (flat.includes(squash(p))) return { region: 'countryside', area: p }
  if (rural) for (const d of UB_DISTRICTS) if (d === 'Сүхбаатар' && flat.includes(squash(d))) return { region: 'countryside', area: 'Сүхбаатар' }
  return null
}

/** The faster Ulaanbaatar option, told by its code (delivery may be free for both). */
const isExpress = (m: { code: string }) => m.code.includes('express')

function shippingFor(input: PurchaseInput, region: 'ub' | 'countryside', current?: string): string | undefined {
  const probe = input.u.probe
  const methods = input.tc.shipping
  if (region === 'countryside') return methods.find((m) => m.region === 'countryside')?.code
  if (/(?:шуурхай|express|тухайн\s+өдөр|өнөөдөр)/iu.test(probe)) return methods.find((m) => m.region === 'ub' && isExpress(m))?.code ?? current
  if (/(?:энгийн|standard)/iu.test(probe)) return methods.find((m) => m.region === 'ub' && !isExpress(m))?.code ?? current
  const keep = methods.find((m) => m.code === current && m.region === region)
  return keep?.code ?? methods.find((m) => m.region === region)?.code
}

function priced(input: PurchaseInput, p: CatalogProduct, d: OrderDraft) {
  const v = variantOf(p, d.colorId, d.size)
  const method = input.tc.shipping.find((m) => m.code === d.shipping)
  if (!v || !method) return null
  const subtotal = v.price * d.quantity
  const fee = shippingFeeFor(subtotal, method)
  return { v, method, subtotal, fee, total: subtotal + fee }
}

function summary(input: PurchaseInput, p: CatalogProduct, d: OrderDraft): PurchaseOutcome {
  const price = priced(input, p, d)
  if (!price) return outcome({ text: addressPrompt(input), suggestions: [TEST_ADDRESS], intent: 'chat_order', draft: { ...d, step: 'address', updatedAt: input.now } })
  const policy = reservationPolicy(input.tc.settings)
  const lang = input.tc.lang
  const address = d.address?.includes(d.district ?? '') ? d.address : `${d.district}, ${d.address}`
  const lines =
    lang === 'en'
      ? [
          '**Order summary:**',
          `- ${variantLabel(p, d, lang)} × ${d.quantity} — ${money(price.subtotal)}`,
          `- Delivery: ${SHIPPING_NAME_EN[price.method.code] ?? price.method.name} — ${price.fee === 0 ? 'free' : money(price.fee)} (${SHIPPING_ETA_EN[price.method.eta] ?? price.method.eta})`,
          `- **Total: ${money(price.total)}**`,
          `- Name: ${d.name}`,
          `- Phone: ${formatPhone(d.phone)}`,
          `- Address: ${address}`,
          `- Payment: QPay, on the order page. If it is not paid within ${policy.minutes} minutes the order is cancelled and the item is released.`,
          '',
          'Shall I confirm it? Write "yes". To correct something, write the right details; to cancel, write "no".',
        ]
      : [
          '**Захиалгын мэдээлэл:**',
          `- ${variantLabel(p, d)} × ${d.quantity} — ${money(price.subtotal)}`,
          `- Хүргэлт: ${price.method.name.replace(' — ', ', ')}, ${price.fee === 0 ? 'үнэгүй' : money(price.fee)} (${price.method.eta})`,
          `- **Нийт: ${money(price.total)}**`,
          `- Нэр: ${d.name}`,
          `- Утас: ${formatPhone(d.phone)}`,
          `- Хаяг: ${address}`,
          `- Төлбөр: QPay, захиалгын хуудсан дээр. ${reservationWindowText(policy.minutes)} дотор төлөөгүй бол захиалга цуцлагдана.`,
          `- ${SAMPLE_SHOP_LINE}`,
          '',
          'Баталгаажуулах уу? «Тийм» гэж бичнэ үү. Засах бол зөв мэдээллээ бичээрэй, болих бол «Үгүй».',
        ]
  return outcome({
    text: lines.join('\n'),
    intent: 'chat_order',
    draft: { ...d, step: 'confirm', expectedTotal: price.total, updatedAt: input.now },
    productIds: [p.id],
    suggestions: [tx(input, 'Тийм', 'Yes'), tx(input, 'Үгүй', 'No')],
    events: ['chat_order_summary'],
  })
}

const cancel = (input: PurchaseInput, productIds: string[]): PurchaseOutcome =>
  outcome({ text: tx(input, 'За, захиалгыг цуцаллаа. Хүссэн үедээ дахин захиалж болно.', 'Okay, I have cancelled the order. You can order again whenever you like.'), intent: 'purchase_cancelled', draft: null, productIds, events: ['chat_order_cancelled'] })

async function create(input: PurchaseInput, p: CatalogProduct, d: OrderDraft): Promise<PurchaseOutcome> {
  const price = priced(input, p, d)
  if (!input.placeOrder || !price || !d.name || !d.phone || !d.district || !d.address) return summary(input, p, d)
  try {
    const result = await input.placeOrder({
      conversationId: input.conversationId,
      draftId: d.id,
      variantId: price.v.id,
      quantity: d.quantity,
      name: d.name,
      phone: d.phone,
      shippingMethod: price.method.code,
      district: d.district,
      address: d.address,
      expectedTotal: d.expectedTotal ?? price.total,
    })
    const window = reservationWindowText(result.reservationMinutes)
    const lines = result.simulated
      ? [tx(input, `Туршилтын захиалга: №${result.number} (админы туршилтын чат — захиалга үүсээгүй, үлдэгдэл өөрчлөгдөөгүй).`, `Test order: ${result.number} (admin test chat — no order was created and stock did not change).`), tx(input, `Нийт: ${money(result.total)}.`, `Total: ${money(result.total)}.`)]
      : input.tc.lang === 'en'
        ? [
            result.duplicate ? `This order is already registered: **${result.number}**.` : `Your order is registered: **${result.number}**.`,
            `Total: **${money(result.total)}** (delivery ${result.shippingFee === 0 ? 'free' : money(result.shippingFee)}).`,
            `Please pay on the [order page](/orders/${result.number}) with QPay.`,
            `If it is not paid within ${result.reservationMinutes} minutes the order is cancelled automatically and the item is released.`,
            'You can follow your order on the [My orders](/orders) page, or ask me here with the order number.',
          ]
        : [
            result.duplicate ? `Энэ захиалга аль хэдийн бүртгэгдсэн: **№${result.number}**.` : `Захиалга бүртгэгдлээ: **№${result.number}**.`,
            `Нийт: **${money(result.total)}** (хүргэлт ${result.shippingFee === 0 ? 'үнэгүй' : money(result.shippingFee)}).`,
            `Төлбөрөө [захиалгын хуудаснаас](/orders/${result.number}) хийнэ үү.`,
            `${window} дотор төлөөгүй бол захиалга автоматаар цуцлагдаж, бараа чөлөөлөгдөнө.`,
            'Захиалгынхаа явцыг [Миний захиалга](/orders) хуудаснаас, эсвэл энд дугаараар нь асууж шалгана.',
          ]
    return outcome({
      text: lines.join('\n'),
      intent: 'chat_order_created',
      draft: null,
      productIds: [p.id],
      actions: result.simulated ? [] : [{ type: 'link', href: `/orders/${result.number}`, label: tx(input, `Захиалга №${result.number}`, `Order ${result.number}`) }],
      events: [result.duplicate ? 'chat_order_duplicate' : 'chat_order_created'],
      orderNumber: result.number,
    })
  } catch (err) {
    const code = (err as { code?: string }).code ?? ''
    const details = (err as { details?: Record<string, unknown> }).details ?? {}
    if (code === 'stock_changed' || code === 'insufficient_stock') {
      return { ...offer(input, p, { ...d, step: 'offer' }, ['chat_order_failed']), text: tx(input, `Уучлаарай, энэ хооронд ${variantLabel(p, d)}-ийн үлдэгдэл өөрчлөгдсөн тул захиалга үүссэнгүй. Өөр хэмжээ, өнгө сонгох уу?`, `Sorry, the stock of ${variantLabel(p, d, input.tc.lang)} changed in the meantime, so the order was not created. Would you like to pick another size or colour?`) }
    }
    if (code === 'total_changed') {
      const again = summary(input, p, d)
      return { ...again, text: `${tx(input, 'Үнэ эсвэл хүргэлтийн төлбөр өөрчлөгдсөн байна. Шинэ дүнгээр шалгана уу', 'The price or delivery fee has changed. Please check the new total')}:\n\n${again.text}`, events: ['chat_order_failed', 'chat_order_summary'] }
    }
    if (code === 'reservation_limit') {
      const number = typeof details.number === 'string' ? details.number : null
      return outcome({
        text: [
          tx(input, `Танд төлбөр хүлээгдэж буй чат захиалга${number ? ` №${number}` : ''} байна. Шинэ захиалга үүсгэхийн өмнө түүнийгээ төлөх эсвэл хугацаа нь дуусахыг хүлээнэ үү.`, `You already have a chat order waiting for payment${number ? ` (${number})` : ''}. Please pay for it, or wait for it to expire, before creating a new one.`),
          number ? `[${tx(input, 'Захиалга №', 'Order ')}${number}](/orders/${number})` : '',
          tx(input, 'Өөрчлөх бол «ажилтантай холбогдох» гэж бичээрэй.', 'To change it, write "talk to a person".'),
        ].filter(Boolean).join('\n'),
        intent: 'chat_order_failed',
        draft: null,
        productIds: [p.id],
        actions: number ? [{ type: 'link', href: `/orders/${number}`, label: tx(input, `Захиалга №${number}`, `Order ${number}`) }] : [],
        events: ['chat_order_failed', 'reservation_limit'],
      })
    }
    if (code === 'quantity_limit') {
      return outcome({
        text: tx(input, `Чатаар нэг бараанаас хамгийн ихдээ ${reservationPolicy(input.tc.settings).maxQuantityPerItem} ширхэг захиална. Их тоогоор авах бол сагсаар захиалах эсвэл ажилтантай холбогдоорой.`, `In the chat you can order at most ${reservationPolicy(input.tc.settings).maxQuantityPerItem} of one item. For a larger quantity, order through the cart or talk to a staff member.`),
        intent: 'chat_order_failed',
        draft: { ...d, step: 'offer', updatedAt: input.now },
        productIds: [p.id],
        handoff: 'bulk_order',
        events: ['chat_order_failed', 'bulk_quantity'],
      })
    }
    if (code === 'rate_limited') {
      return outcome({ text: tx(input, 'Хэт олон захиалга оролдлоо. Түр хүлээгээд «тийм» гэж дахин бичнэ үү.', 'Too many order attempts. Please wait a moment and write "yes" again.'), intent: 'chat_order_failed', draft: d, productIds: [p.id], events: ['chat_order_failed'] })
    }
    return outcome({
      text: tx(input, 'Уучлаарай, захиалгыг одоо үүсгэж чадсангүй. Сагсаар захиалах эсвэл ажилтантай холбогдоно уу — яриаг ажилтанд шилжүүллээ.', 'Sorry, I could not create the order right now. Please order through the cart or contact a staff member — I have handed this chat over to staff.'),
      intent: 'chat_order_failed',
      draft: null,
      productIds: [p.id],
      handoff: 'order_problem',
      actions: [{ type: 'link', href: `/products/${p.slug}`, label: tx(input, 'Барааны хуудас', 'Product page') }],
      events: ['chat_order_failed'],
    })
  }
}

/** Starts (or restarts) a purchase. */
async function start(input: PurchaseInput, p: CatalogProduct | null, quantity: number): Promise<PurchaseOutcome> {
  const draft: OrderDraft = { id: input.randomId(), step: 'product', quantity, createdAt: input.now, updatedAt: input.now }
  if (!p) {
    const choices = input.ambiguous.length > 1 ? input.ambiguous : []
    if (choices.length) {
      return outcome({
        text: [tx(input, 'Аль барааг авах вэ?', 'Which product would you like?'), ...choices.slice(0, 6).map((c, i) => `${i + 1}) ${link(c)} — ${money(c.minPrice)}`)].join('\n'),
        intent: 'purchase',
        draft,
        productIds: choices.slice(0, 6).map((c) => c.id),
        candidates: choices.slice(0, 6).map((c) => c.id),
        events: ['purchase_intent'],
      })
    }
    return outcome({
      text: tx(input, 'Аль барааг авах вэ? Барааны нэр эсвэл төрлийг бичээрэй (жишээ: «хар hoodie L авъя»), эсвэл барааны хуудсан дээрээс надаас асуугаарай.', 'Which product would you like? Write the product name or type (for example: "I will take the black hoodie in L"), or ask me on the product page.'),
      intent: 'purchase',
      draft,
      events: ['purchase_intent'],
    })
  }
  const d: OrderDraft = { ...draft, productId: p.id }
  const picked = pickVariant(input, p, d)
  const next: OrderDraft = { ...d, colorId: picked.colorId, size: picked.size }
  if (picked.unknown) return askVariant(input, p, { ...next, colorId: picked.unknown.endsWith('өнгө') ? null : next.colorId, size: picked.unknown.endsWith('хэмжээ') ? null : next.size }, tx(input, `${p.name} ${picked.unknown}гүй.`, `${p.name} does not come in ${picked.unknownEn}.`))
  if (!next.colorId || !next.size) return { ...askVariant(input, p, next), events: ['purchase_intent'] }
  const offered = offer(input, p, next, ['purchase_intent'])
  if (input.u.addToCart && offered.events.includes('offer')) return addToCartNow(input, p, next)
  if (input.u.chatHere && offered.events.includes('offer')) return contactPrompt(input, p, offered.draft!)
  return offered
}

/** Continues an active draft; null means the message was about something else (the draft stays). */
async function continueDraft(input: PurchaseInput, d: OrderDraft): Promise<PurchaseOutcome | null> {
  const { u, tc } = input
  const p = d.productId ? tc.catalog.find((x) => x.id === d.productId) ?? null : null
  if (d.step !== 'product' && !p) return null
  // Another product named with purchase intent restarts the purchase.
  if (u.buy && input.product && input.product.id !== d.productId) return null

  if (d.step === 'product') {
    if (u.no) return cancel(input, [])
    if (!input.product) return null
    return start(input, input.product, u.quantity ?? d.quantity)
  }
  if (!p) return null
  const q = variantQuery(p, u, input.focus)
  const mentionsVariant = q.colors.length > 0 || q.sizes.length > 0 || q.unknownColors.length > 0 || q.unknownSizes.length > 0
  // "Өөр ямар hoodie байгаа вэ?" asks about other products: the search answers it and the
  // draft stays as it is for «энд захиалъя» later.
  const browsing =
    !u.buy &&
    !u.chatHere &&
    !u.addToCart &&
    (u.browse ||
      u.catalogQuestion ||
      (/(?:^|\s)(?:өөр|бусад)\s/u.test(u.norm) && u.garments.length > 0 && !u.topics.includes('other_color') && !u.topics.includes('other_size')))

  if (d.step === 'variant') {
    if (u.no) return cancel(input, [p.id])
    if (browsing) return null
    if (!mentionsVariant && !u.numbered && !u.quantity) return null
    const picked = pickVariant(input, p, d)
    const next: OrderDraft = { ...d, colorId: picked.colorId, size: picked.size, quantity: u.quantity ?? d.quantity, updatedAt: input.now }
    if (picked.unknown) return askVariant(input, p, next, tx(input, `${p.name} ${picked.unknown}гүй.`, `${p.name} does not come in ${picked.unknownEn}.`))
    if (!next.colorId || !next.size) return askVariant(input, p, next)
    const offered = offer(input, p, next, [])
    if (u.addToCart && offered.events.includes('offer')) return addToCartNow(input, p, next)
    return offered
  }
  if (d.step === 'offer') {
    if (u.no) return cancel(input, [p.id])
    if (u.addToCart) return addToCartNow(input, p, d)
    if (u.chatHere) return contactPrompt(input, p, d)
    if (browsing) return null
    if (mentionsVariant || u.quantity) {
      const picked = pickVariant(input, p, d)
      return offer(input, p, { ...d, colorId: picked.colorId, size: picked.size, quantity: u.quantity ?? d.quantity, updatedAt: input.now }, [])
    }
    if (u.yes || u.buy) {
      return outcome({
        text: tx(input, 'Сагсаар захиалах бол дээрх «Сагсанд нэмэх» товчийг дарна уу. Энд чатаар захиалах бол «энд захиалъя» гэж бичээрэй.', 'To order through the cart, press the "Add to cart" button above. To order here in the chat, write "order here".'),
        intent: 'purchase',
        draft: { ...d, updatedAt: input.now },
        productIds: [p.id],
        suggestions: [tx(input, 'Энд захиалъя', 'Order here'), tx(input, 'Сагсанд нэм', 'Add to cart')],
      })
    }
    return null
  }
  if (d.step === 'contact') {
    if (u.no) return cancel(input, [p.id])
    const phone = parsePhone(u.raw) ?? d.phone ?? null
    const name = parseName(u.raw) || d.name || ''
    if (!phone) {
      if (/\d{4,}/.test(u.raw)) return outcome({ text: tx(input, 'Утасны дугаар 8 оронтой байна (жишээ: 9911 2233). Дахин бичнэ үү.', 'A phone number has 8 digits (for example: 9911 2233). Please write it again.'), intent: 'chat_order', draft: { ...d, name: name || d.name, updatedAt: input.now }, productIds: [p.id] })
      if (name && u.raw.trim().split(/\s+/).length <= 3 && !/[?？]/.test(u.raw) && !u.buy) {
        return outcome({ text: tx(input, `${name}, утасны дугаараа бас бичнэ үү (8 оронтой).`, `${name}, please also write your phone number (8 digits).`), intent: 'chat_order', draft: { ...d, name, updatedAt: input.now }, productIds: [p.id] })
      }
      return null
    }
    if (!name) return outcome({ text: tx(input, 'Нэрээ бас бичнэ үү.', 'Please also write your name.'), intent: 'chat_order', draft: { ...d, phone, updatedAt: input.now }, productIds: [p.id] })
    return outcome({ text: addressPrompt(input), suggestions: [TEST_ADDRESS], intent: 'chat_order', draft: { ...d, name, phone, step: 'address', updatedAt: input.now }, productIds: [p.id] })
  }
  if (d.step === 'address') {
    if (u.no) return cancel(input, [p.id])
    const area = parseArea(u.raw) ?? parseArea(u.norm)
    const looksLikeAddress = !!area || /(?:хороо|байр|тоот|орц|гудамж|хотхон|хороолол|сум|horoo|bair|toot|hothon|khoroo|building|apartment|apt\b|street|district|entrance|door\b|block\b|soum)/iu.test(u.probe)
    if (!looksLikeAddress) return null
    const address = u.raw.trim().slice(0, 300)
    if (!area) {
      return outcome({
        text: tx(input, `Аль дүүрэг вэ? (${UB_DISTRICTS.join(', ')}). Орон нутаг бол аймгаа бичнэ үү.`, `Which district is it? (${UB_DISTRICTS.join(', ')}). For the countryside, write the aimag.`),
        intent: 'chat_order',
        draft: { ...d, address: address.length >= 8 ? address : d.address, updatedAt: input.now },
        productIds: [p.id],
      })
    }
    const fullAddress = address.length >= 8 ? address : d.address
    const next: OrderDraft = { ...d, district: area.area, shipping: shippingFor(input, area.region, d.shipping), address: fullAddress, updatedAt: input.now }
    if (!fullAddress || fullAddress.replace(/\s+/g, '').length < 8 || squash(fullAddress) === squash(area.area)) {
      return outcome({ text: tx(input, `${area.area} — хороо, байр, орц, тоотоо бас бичнэ үү.`, `${area.area} — please also write the khoroo, building, entrance and door number.`), intent: 'chat_order', draft: { ...next, address: undefined }, productIds: [p.id] })
    }
    return summary(input, p, next)
  }
  if (d.step === 'confirm') {
    if (u.yes) return create(input, p, d)
    if (u.no) return cancel(input, [p.id])
    // Corrections: a new phone, address, delivery speed, colour, size or quantity.
    let next: OrderDraft = { ...d, updatedAt: input.now }
    let changed = false
    const phone = parsePhone(u.raw)
    if (phone && phone !== d.phone) {
      next = { ...next, phone, name: parseName(u.raw) || d.name }
      changed = true
    }
    const area = parseArea(u.raw)
    if (area) {
      next = { ...next, district: area.area, shipping: shippingFor(input, area.region, d.shipping), address: u.raw.trim().length >= 8 ? u.raw.trim().slice(0, 300) : d.address }
      changed = true
    } else if (/(?:шуурхай|express|энгийн|standard)/iu.test(u.probe)) {
      const region = tc.shipping.find((m) => m.code === d.shipping)?.region === 'countryside' ? 'countryside' : 'ub'
      next = { ...next, shipping: shippingFor(input, region, d.shipping) }
      changed = true
    }
    if (mentionsVariant || u.quantity) {
      const picked = pickVariant(input, p, d)
      const variantNext: OrderDraft = { ...next, colorId: picked.colorId, size: picked.size, quantity: u.quantity ?? d.quantity }
      const check = offer(input, p, variantNext, [])
      if (!check.events.includes('offer')) return check
      next = variantNext
      changed = true
    }
    if (changed) return summary(input, p, next)
    return null
  }
  return null
}

/** The purchase layer of a turn. Null = not a purchase turn (any draft stays as it was). */
export async function purchaseTurn(input: PurchaseInput): Promise<PurchaseOutcome | null> {
  const { u } = input
  if (input.draft) {
    const continued = await continueDraft(input, input.draft)
    if (continued) return continued
  }
  if (!u.buy && !u.chatHere) return null
  const p = input.product ?? (input.ambiguous.length > 1 ? null : input.focus ? input.tc.catalog.find((x) => x.id === input.focus!.productId) ?? null : null)
  return start(input, p, u.quantity ?? 1)
}

/** Picks a candidate by number ("2") for the purchase layer and routing alike. */
export function pickCandidate(text: string, candidates: CatalogProduct[]): CatalogProduct | null {
  const pick = parseNumberedChoice(text)
  if (!pick) return null
  const index = pick.index < 0 ? candidates.length - 1 : pick.index
  return candidates[index] ?? null
}
