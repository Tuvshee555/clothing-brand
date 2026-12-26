// One customer message → one reply, with no database access: the catalogue
// context, conversation memory and the order/cart/AI functions are passed in,
// so the whole conversation flow is testable. Layer order (Lorentz turn.ts at
// 69e4110, adapted to clothing):
//   0. hand-over triggers: payment claim → complaint → request for a person
//   1. purchase layer: an active chat order draft, or purchase intent
//   2. order status (number + phone, or this browser's own orders) and tracking help
//   3. thanks / greeting
//   4. the owner's own FAQ (quoted verbatim), then store policies (delivery time,
//      delivery, returns, exchange, payment, ordering…)
//   5. product answers from the database: exact colour × size stock, price, colours,
//      sizes, material/care/fit, size chart, comparison — named, numbered or in focus
//   6. search / browse with filters (type, price limit, colour, size, season, audience)
//   7. AI behind the fact check (open questions, recommendations, unread phrasing)
//   8. an honest fallback that offers a person. Never silence, never an invented fact.
import type { ChatAction } from '@/lib/assistant/types'
import { sizeLabel, TAG_LABELS } from '@/lib/catalog'
import { sortCatalog, type CatalogProduct } from '@/lib/catalog-filter'
import { measurementText } from '@/lib/chat/everyday'
import type { HandoffReason } from '@/lib/chat/handover'
import { matchFaq } from '@/lib/chat/knowledge'
import { detectLang, type Lang } from '@/lib/chat/lang'
import { FASHION_ALIASES, HUE_LABELS, huesOfColor } from '@/lib/assistant/fashion'
import { ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, type OrderStatus, type PaymentStatus } from '@/lib/orders'
import {
  colorsAnswer,
  compareAnswer,
  factsAnswer,
  imagesAnswer,
  link,
  listAnswer,
  money,
  policyAnswer,
  priceAnswer,
  sizeAdviceAnswer,
  sizesAnswer,
  stockAnswer,
  type Answer,
  type Focus,
} from './answers'
import { askedLength, commonAnswer, sizesOf, tagWords, waterAnswer } from './common'
import { withDoor, type AskDoor } from './door'
import type { AiResult } from './llm'
import { memoryNote } from './llm'
import { pickCandidate, purchaseTurn, readDraft, type AddToCart, type OrderDraft, type PlaceChatOrder } from './purchase'
import { listCategories, type ToolContext } from './tools'
import { fitsGarment, productRefs, understand, type Topic, type Understood } from './understand'

export interface ChatState {
  focus?: Focus | null
  /** The last numbered list ("2" picks from it) and the question that produced it. */
  candidates?: { productIds: string[]; question: string | null; at: number } | null
  /** The product page the customer had open on the previous message. */
  pageSlug?: string | null
  draft?: OrderDraft | null
  lastOrderNumber?: string | null
  /** An order number the customer gave, waiting for the phone number. */
  pendingOrderLookup?: { number: string; at: number } | null
  /** Consecutive replies that did not answer. */
  unanswered?: number
  /** Set while staff have been asked for (the hand-over reason). */
  handoffReason?: HandoffReason | null
  lastIntent?: string
  /** The language the customer writes in; kept until they clearly switch. */
  lang?: Lang
}

export interface OrderStatusView {
  number: string
  status: OrderStatus
  paymentStatus: PaymentStatus
  total: number
  placedAt: string
  expiresAt?: string | null
}

export interface TurnInput {
  text: string
  /** Where the customer writes. Messenger and Instagram customers are answered by staff in the Page inbox. */
  channel?: 'website' | 'test' | 'messenger' | 'instagram'
  history: { role: 'user' | 'assistant'; text: string }[]
  state: ChatState
  tc: ToolContext
  pageSlug: string | null
  now: number
  conversationId: string
  randomId: () => string
  /** Null when AI is unavailable (no key, owner turned it off, budget spent). */
  askAi: ((args: { memory: string; history: { role: 'user' | 'assistant'; content: string }[] }) => Promise<AiResult>) | null
  /** Ursgal Digital's answer door for what the rules do not know (door.ts); null or unset where unused. */
  askDoor?: AskDoor | null
  placeOrder: PlaceChatOrder | null
  addToCart: AddToCart | null
  lookupOrder: (number: string, phone: string) => Promise<OrderStatusView | null>
  visitorOrders: () => Promise<OrderStatusView[]>
}

export interface TurnOutput {
  text: string
  intent: string
  mode: 'rules' | 'ai'
  productIds: string[]
  actions: ChatAction[]
  suggestions: string[]
  state: ChatState
  events: string[]
  handoff: HandoffReason | null
  orderNumber?: string
  cartChanged?: boolean
  ai: AiResult | null
  /** The model call failed (network, HTTP, timeout): logged as a problem, never shown. */
  aiError?: string | null
}

const HUE_LABELS_EN: Record<string, string> = { black: 'black', white: 'white', grey: 'grey', beige: 'beige', brown: 'brown', blue: 'blue', green: 'green', red: 'red', yellow: 'yellow', pink: 'pink', purple: 'purple', pattern: 'patterned' }
const TAG_LABELS_EN: Record<string, string> = { winter: 'winter', summer: 'summer', autumn: 'autumn', office: 'office', layering: 'layering', oversized: 'oversized', cashmere: 'cashmere', wool: 'wool', leather: 'leather', linen: 'linen' }
const PRODUCT_TOPICS: Topic[] = ['price', 'stock', 'colors', 'other_color', 'sizes', 'other_size', 'material', 'care', 'fit', 'size_advice', 'description', 'images', 'compare']

const HANDOFF_TEXT: Record<'customer_request' | 'complaint' | 'payment_claim', string> = {
  customer_request: 'Ойлголоо — яриаг ажилтанд шилжүүллээ. Ажилтан энэ чатаар хариулна. Нэр, утасны дугаараа үлдээвэл холбогдоход хялбар.',
  complaint: 'Уучлаарай, ийм зүйл тохиолдсонд харамсаж байна. Асуудлыг ажилтанд шилжүүллээ — захиалгын дугаар (MN-…) болон юу болсныг товч бичээрэй, ажилтан энэ чатаар хариулна.',
  payment_claim: 'Баярлалаа. Төлбөрийг чатаар баталгаажуулах боломжгүй тул ажилтан шалгана — захиалгын дугаараа (MN-…) бичнэ үү. Төлбөрийн төлвийг захиалгын хуудаснаас харна.',
}
const HANDOFF_TEXT_EN: typeof HANDOFF_TEXT = {
  customer_request: 'Understood — I have passed this conversation to a staff member. They will reply in this chat. Leave your name and phone number if you like, so they can reach you easily.',
  complaint: 'I am sorry about that. I have passed the problem to a staff member — please write the order number (MN-…) and briefly what happened, and they will reply in this chat.',
  payment_claim: 'Thank you. I cannot confirm a payment in the chat, so a staff member will check it — please write your order number (MN-…). The payment status is shown on the order page.',
}
const DEMO_HANDOFF_NOTE_EN = 'Demo: press «Админыг үзэх» at the top of the page, then open «Ажилтанд шилжүүлэх» to take over this chat and reply yourself.'
const ORDER_STATUS_EN: Record<OrderStatus, string> = { pending: 'Pending', confirmed: 'Confirmed', processing: 'Being prepared', shipped: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled' }
const PAYMENT_STATUS_EN: Record<PaymentStatus, string> = { unpaid: 'Unpaid', simulated: 'Simulated payment', paid: 'Paid', refunded: 'Refunded' }
const ENGLISH_GREETING = 'Hello! Ask me about products, colours, sizes, stock, delivery and returns — I check the shop database and answer.'
const DEMO_HANDOFF_NOTE = 'Жишээ сайт тул та өөрөө хариулаад үзэж болно: дээрх «Админыг үзэх» дараад «Ажилтанд шилжүүлэх» хэсгийг нээгээрэй.'

function orderLine(o: OrderStatusView, lang: Lang = 'mn'): string {
  const en = lang === 'en'
  const time = o.expiresAt ? new Date(o.expiresAt).toLocaleTimeString(en ? 'en-GB' : 'mn-MN', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', minute: '2-digit' }) : ''
  const expiry = o.paymentStatus === 'unpaid' && o.status === 'pending' && o.expiresAt ? (en ? ` · pay by ${time} (Ulaanbaatar time)` : ` · төлөх хугацаа ${time} хүртэл`) : ''
  const status = en ? ORDER_STATUS_EN[o.status] : ORDER_STATUS_LABELS[o.status]
  const payment = (en ? PAYMENT_STATUS_EN[o.paymentStatus] : PAYMENT_STATUS_LABELS[o.paymentStatus]).toLowerCase()
  return `- [${o.number}](/orders/${o.number}) — ${status}, ${payment} · ${money(o.total)}${expiry}`
}

export async function runTurn(input: TurnInput): Promise<TurnOutput> {
  return withDoor(input, await rulesTurn(input))
}

async function rulesTurn(input: TurnInput): Promise<TurnOutput> {
  const { now } = input
  // The customer's language for this whole turn (sticky across the conversation).
  const lang = detectLang(input.text, input.state.lang)
  const en = lang === 'en'
  const tx = <T,>(mn: T, enText: T): T => (en ? enText : mn)
  const tc: ToolContext = { ...input.tc, lang }
  const u = understand(input.text)
  const catalog = tc.catalog
  const byId = (id: string | null | undefined) => (id ? (catalog.find((p) => p.id === id) ?? null) : null)
  const state: ChatState = { ...input.state, lang }

  // The product in focus: a newly opened product page wins over the conversation's focus.
  const pageProduct = input.pageSlug ? (catalog.find((p) => p.slug === input.pageSlug) ?? null) : null
  let focus: Focus | null = state.focus && byId(state.focus.productId) ? state.focus : null
  if (pageProduct && (state.pageSlug !== input.pageSlug || !focus)) focus = { productId: pageProduct.id, at: now }
  state.pageSlug = input.pageSlug
  const focusProduct = byId(focus?.productId)
  const candidates = (state.candidates?.productIds ?? []).map(byId).filter((p): p is CatalogProduct => !!p)
  const draft = readDraft(state.draft, now)
  if (!draft) state.draft = null

  const done = (a: Answer & { intent: string; mode?: 'rules' | 'ai'; handoff?: HandoffReason | null; orderNumber?: string; cartChanged?: boolean; ai?: AiResult | null; aiError?: string | null; draft?: OrderDraft | null }): TurnOutput => {
    const next: ChatState = { ...state, lastIntent: a.intent }
    if (a.focus !== undefined && a.focus !== null) next.focus = a.focus
    else if (focus && !next.focus) next.focus = focus
    if (a.candidates?.length) next.candidates = { productIds: a.candidates, question: a.events.includes('search') || a.intent === 'clarify' ? u.raw : null, at: now }
    if (a.draft !== undefined) next.draft = a.draft
    if (a.orderNumber) next.lastOrderNumber = a.orderNumber
    const unanswered = a.events.includes('unanswered') && !a.events.includes('product_answer')
    next.unanswered = unanswered ? (state.unanswered ?? 0) + 1 : 0
    if (a.handoff) next.handoffReason = a.handoff
    let text = a.text
    // A purchase in progress is not forgotten when the customer asks something else.
    if (draft && a.draft === undefined && draft.step === 'confirm') text += tx('\n\n(Захиалгаа баталгаажуулах бол «тийм», болих бол «үгүй» гэж бичнэ үү.)', '\n\n(To confirm your order write "yes"; to cancel it write "no".)')
    return {
      text,
      intent: a.intent,
      mode: a.mode ?? 'rules',
      productIds: a.productIds,
      actions: a.actions,
      suggestions: a.suggestions.slice(0, 4),
      state: next,
      events: a.events,
      handoff: a.handoff ?? null,
      orderNumber: a.orderNumber,
      cartChanged: a.cartChanged,
      ai: a.ai ?? null,
      aiError: a.aiError ?? null,
    }
  }
  const empty = { productIds: [] as string[], actions: [] as ChatAction[], suggestions: [] as string[], events: [] as string[] }

  // ── 0. Hand-over triggers ──
  if (u.handoff) {
    const again = state.handoffReason ? tx('Ажилтанд аль хэдийн мэдэгдсэн байгаа, удахгүй энэ чатаар хариулна. ', 'A staff member has already been notified and will reply in this chat soon. ') : ''
    // The demo note points visitors of the website chat to the demo admin. A Messenger or Instagram
    // customer is answered by staff in the Page inbox, which that admin cannot see.
    const demoNote = input.channel === 'messenger' || input.channel === 'instagram' ? '\n' : `\n\n${tx(DEMO_HANDOFF_NOTE, DEMO_HANDOFF_NOTE_EN)}`
    const reasonTexts = tx(HANDOFF_TEXT, HANDOFF_TEXT_EN)
    const text = again
      ? `${again}${tx('Нэмэлт мэдээлэл байвал энд бичээрэй.', 'If you have more details, write them here.')}`
      : `${reasonTexts[u.handoff as keyof typeof HANDOFF_TEXT] ?? reasonTexts.customer_request}${demoNote}\n${tx('Тэр хооронд бараа, үлдэгдлийн талаар надаас асууж болно.', 'Meanwhile you can still ask me about products and stock.')}`
    return done({ ...empty, text, intent: 'handoff', handoff: u.handoff, events: [`handover:${u.handoff}`] })
  }

  // ── Everyday questions about the shop, not about a product (the owner's own FAQ still wins) ──
  if (!draft) {
    const common = commonAnswer(tc, u.probe)
    if (common) {
      const own = matchFaq(input.text, tc.faqs, FASHION_ALIASES)
      return done(own ? { ...empty, text: own.answer, intent: 'faq', events: ['shop_faq'] } : { ...common, intent: 'policy' })
    }
  }

  // ── Which products the message refers to ──
  const allRefs = productRefs(u, catalog)
  // "Богино даашинз": the ones whose own description says short, never «…урт даашинз».
  const length = askedLength(tc, u.norm, allRefs.typed)
  const byLength = length
    ? { named: length.word === 'богино' ? [] : allRefs.named, strong: length.word !== 'богино' && allRefs.strong, typed: length.products.length ? length.products : allRefs.typed.filter((p) => length.word !== 'богино' || !/(?:^|\s)урт(?:\s|$)/iu.test(p.name)) }
    : allRefs
  // "Эрэгтэй хар туфли 42": a women's shoe is never the answer, however well its name fits.
  const suits = (p: CatalogProduct) => !u.audience || p.audience === u.audience || p.audience === 'unisex'
  const refs = u.audience ? { ...byLength, named: byLength.named.filter(suits), typed: byLength.typed.some(suits) ? byLength.typed.filter(suits) : byLength.typed } : byLength
  let picked = u.numbered && candidates.length ? pickCandidate(input.text, candidates) : null
  // "2 L размер байгаа юу?": a pick from the last list followed by the question about it
  // (but "30 размер…", "2 ширхэг…" are a size and a quantity, not a pick).
  if (!picked && candidates.length) {
    const lead = /^\s*(\d{1,2})\s*(?:[.)-]\s*|\s+)(?!(?:ширхэг|шир|ш|размер|хэмжээ|size|razmer|shirheg|sh)(?:\s|$))\S/iu.exec(input.text)
    const n = lead ? Number(lead[1]) : 0
    if (n >= 1 && n <= candidates.length) picked = candidates[n - 1]
  }
  const variantFits = (p: CatalogProduct) => {
    const hues = new Set(u.colors.map((c) => c.hue))
    const colorOk = hues.size === 0 || p.colors.some((c) => [...huesOfColor(c)].some((h) => hues.has(h)))
    const sizeOk = u.sizes.length === 0 || u.sizes.some((s) => p.sizes.includes(s))
    return colorOk && sizeOk
  }
  const searching = u.browse || u.catalogQuestion || u.maxPrice !== null || u.minPrice !== null || u.cheapest || u.priciest
  let product: CatalogProduct | null = picked
  let ambiguous: CatalogProduct[] = []
  // A name match of another type is not the product ("хөлийн урт … пүүз" is not «Урт арьсан пальто»).
  if (!product && refs.named.length === 1 && !(searching && !refs.strong) && fitsGarment(refs.named[0], u)) product = refs.named[0]
  else if (!product && refs.named.length > 1) {
    const narrowed = refs.named.filter((p) => variantFits(p) && fitsGarment(p, u))
    if (narrowed.length === 1 && !searching) product = narrowed[0]
    else ambiguous = narrowed.length ? narrowed : refs.named
  }
  const asksAboutProduct = u.topics.some((t) => PRODUCT_TOPICS.includes(t)) || u.colors.length > 0 || u.sizes.length > 0
  if (!product && !ambiguous.length && refs.typed.length) {
    if (focusProduct && refs.typed.includes(focusProduct) && (u.deictic || (!searching && asksAboutProduct))) product = focusProduct
    else if (refs.typed.length === 1 && !searching && suits(refs.typed[0])) product = refs.typed[0]
    else if (u.deictic && !searching) ambiguous = refs.typed.filter(variantFits)
    // "Хар худи L бну?": a colour/size question over a small group (2–3 products) is checked for each.
    else if (!searching && (u.colors.length > 0 || u.sizes.length > 0) && refs.typed.length <= 3) {
      const narrowed = refs.typed.filter(variantFits)
      // "har futbolk M": only one T-shirt comes in black — that is the product.
      if (narrowed.length === 1) product = narrowed[0]
      else ambiguous = narrowed
    }
  }
  // "Пүүз авмаар байна, 30 размер": the one that comes in it is the product; none: the search says so.
  let noneFits = false
  if (!product && !ambiguous.length && u.buy && !searching && refs.typed.length > 1 && (u.colors.length > 0 || u.sizes.length > 0)) {
    const fits = refs.typed.filter(variantFits)
    if (fits.length === 1) product = fits[0]
    noneFits = fits.length === 0
  }
  // "Хар L байгаа юу?" right after a list: about the products just shown, not the whole catalogue.
  const recentList = state.candidates && now - state.candidates.at < 30 * 60_000 ? candidates : []
  if (!product && !ambiguous.length && !refs.typed.length && !refs.named.length && recentList.length > 1 && (u.colors.length > 0 || u.sizes.length > 0) && !searching) {
    const narrowed = recentList.filter(variantFits)
    if (narrowed.length === 1) product = narrowed[0]
    else if (narrowed.length > 1) ambiguous = narrowed
  }
  // "L размер байгаа юу?", "хэд вэ?", "өөр өнгө бий юу?": about the product in focus.
  if (!product && !ambiguous.length && !refs.typed.length && focusProduct && !searching && (u.deictic || asksAboutProduct || (u.numbers.length > 0 && u.numbers.some((n) => focusProduct.sizes.includes(n))))) {
    product = focusProduct
  }
  // A pick from a list answers the question that produced the list.
  let q: Understood = u
  if (picked && state.candidates?.question && !asksAboutProduct) {
    const pending = understand(state.candidates.question)
    q = { ...u, topics: pending.topics, colors: pending.colors, sizes: pending.sizes, norm: `${u.norm} ${pending.norm}`, probe: `${u.probe}\n${pending.probe}` }
  }

  // ── 1. Purchase layer ──
  // "Бэлэг авмаар байна, 200₮ хүртэл юу байна?": a search with no product named is answered with
  // the list, not with "which product?".
  const browsingToBuy = noneFits || (searching && !product && !ambiguous.length && !draft)
  const bought = browsingToBuy ? null : await purchaseTurn({
    u: q,
    tc,
    draft,
    focus: product ? (focus?.productId === product.id ? focus : { productId: product.id, at: now }) : focus,
    product,
    ambiguous: ambiguous.length ? ambiguous : !product && u.buy && refs.typed.length > 1 ? refs.typed.filter(variantFits) : [],
    conversationId: input.conversationId,
    now,
    randomId: input.randomId,
    placeOrder: input.placeOrder,
    addToCart: input.addToCart,
  })
  if (bought) {
    // "Авъя, хэд хоногт ирэх вэ?": the offer and the policy answer together.
    const policy = u.policy && u.policy !== 'size_guide' && bought.events.includes('offer') ? policyAnswer(tc, u.policy).text : ''
    return done({ ...bought, text: policy ? `${bought.text}\n\n${policy}` : bought.text, handoff: bought.handoff ?? null, draft: bought.draft, candidates: bought.candidates })
  }

  // ── 2. Orders ──
  const pending = state.pendingOrderLookup && now - state.pendingOrderLookup.at < 30 * 60_000 ? state.pendingOrderLookup : null
  if (u.orderNumber || (pending && u.phone)) {
    const number = u.orderNumber ?? pending!.number
    const own = (await input.visitorOrders()).find((o) => o.number === number)
    const found = own ?? (u.phone ? await input.lookupOrder(number, u.phone) : null)
    if (found) {
      state.pendingOrderLookup = null
      return done({ ...empty, text: tx(`Захиалгын төлөв:\n${orderLine(found)}\nДэлгэрэнгүй явцыг захиалгын хуудаснаас харна.`, `Order status:\n${orderLine(found, lang)}\nYou can see the full progress on the order page.`), intent: 'order_status', events: ['order_status'], actions: [{ type: 'link', href: `/orders/${found.number}`, label: tx(`Захиалга №${found.number}`, `Order ${found.number}`) }] })
    }
    if (!u.phone) {
      state.pendingOrderLookup = { number, at: now }
      return done({ ...empty, text: tx(`${number} захиалгыг шалгахын тулд захиалгад өгсөн утасны дугаараа бичнэ үү.`, `To check order ${number}, please write the phone number you gave with the order.`), intent: 'order_status', events: ['order_status'] })
    }
    state.pendingOrderLookup = null
    return done({ ...empty, text: tx(`${number} дугаартай, ${u.phone.slice(0, 4)}… утастай захиалга олдсонгүй. Дугаар, утсаа шалгаад дахин бичнэ үү.`, `I could not find order ${number} with a phone number starting ${u.phone.slice(0, 4)}…. Please check the number and the phone and write them again.`), intent: 'order_status', events: ['order_status', 'unanswered'] })
  }
  if (u.policy === 'tracking') {
    const answer = policyAnswer(tc, 'tracking')
    const mine = await input.visitorOrders()
    const text = mine.length ? `${tx('Энэ хөтчөөр хийсэн таны захиалгууд', 'Your orders made in this browser')}:\n${mine.slice(0, 5).map((o) => orderLine(o, lang)).join('\n')}\n\n${answer.text}` : answer.text
    return done({ ...answer, text, intent: 'order_status' })
  }

  // A bare "тийм"/"үгүй" with no draft to confirm (e.g. repeated after the order was created).
  if ((u.yes || u.no) && !draft) {
    const text = state.lastOrderNumber && u.yes
      ? tx(`Захиалга №${state.lastOrderNumber} аль хэдийн бүртгэгдсэн — дахин үүсгэхгүй. Төлбөр, явцыг [захиалгын хуудаснаас](/orders/${state.lastOrderNumber}) харна уу.`, `Order ${state.lastOrderNumber} is already registered — I will not create it again. See its payment and progress on the [order page](/orders/${state.lastOrderNumber}).`)
      : tx('За. Өөр юугаар туслах вэ?', 'Okay. What else can I help you with?')
    return done({ ...empty, text, intent: 'ack', suggestions: tx(['Ямар бараа байна?', 'Хүргэлт хэд хоног вэ?'], ['What do you sell?', 'How many days is delivery?']) })
  }

  // Name and phone left while waiting for a person: pass them on.
  if (state.handoffReason && u.phone && !asksAboutProduct && !u.policy && u.raw.replace(/[\d\s+()-]/g, '').length <= 40) {
    return done({ ...empty, text: tx('Баярлалаа, мэдээллийг тань ажилтанд дамжууллаа. Өөр асуух зүйл байвал энд бичээрэй.', 'Thank you, I have passed your details to a staff member. If you have any other questions, write them here.'), intent: 'contact_capture', handoff: state.handoffReason, events: ['contact_left'] })
  }

  // ── 3. Small talk ──
  if (u.thanks) return done({ ...empty, text: tx('Зүгээр ээ 😊 Өөр асуух зүйл байвал чөлөөтэй бичээрэй.', 'You are welcome 😊 If you have any other questions, feel free to ask.'), intent: 'thanks' })
  if (u.greeting && !asksAboutProduct && !u.policy) {
    const first = !input.history.some((m) => m.role === 'user')
    return done({
      ...empty,
      text: en
        ? first
          ? `${ENGLISH_GREETING}${focusProduct ? `\nYou are looking at ${link(focusProduct)} right now — you can ask about its colours, sizes and stock.` : ''}`
          : 'Hello! How can I help you?'
        : first
          ? `${tc.settings.greeting}${focusProduct ? `\nТа одоо ${link(focusProduct)}-г үзэж байна — өнгө, хэмжээ, үлдэгдлийг нь асууж болно.` : ''}`
          : 'Сайн байна уу! Юугаар туслах вэ?',
      intent: 'greeting',
      suggestions: tx(
        ['Ямар hoodie байна?', 'Хар hoodie L размер байгаа юу?', 'Хамгийн хямд нь аль вэ?', 'Хүргэлт хэд хоног вэ?'],
        ['What hoodies do you have?', 'Is the black hoodie available in size L?', 'Which is the cheapest?', 'How many days is delivery?'],
      ),
    })
  }

  // ── 4. The owner's own FAQ (more specific than a policy, so first), then policies ──
  if (!product && !ambiguous.length && !asksAboutProduct && !searching) {
    const faq = matchFaq(input.text, tc.faqs, FASHION_ALIASES)
    if (faq) return done({ ...empty, text: faq.answer, intent: 'faq', events: ['shop_faq'] })
  }

  const productQuestion = (product || ambiguous.length) && asksAboutProduct
  if (u.policy && !productQuestion) {
    if (u.policy === 'size_guide') return done({ ...sizeAdviceAnswer(tc, product ?? focusProduct, measurementText(input.text)), intent: 'policy' })
    return done({ ...policyAnswer(tc, u.policy), intent: 'policy' })
  }

  // ── 5. Product answers ──
  // There is no children's line: "хүүхдийн гутал" is not in the catalogue, though a product is
  // named "…гутал". Say so instead of offering the adult one.
  // «Хэд вэ?» right after a list, naming nothing: the prices of that list.
  const listed = state.candidates?.productIds.flatMap((id) => tc.catalog.find((p) => p.id === id) ?? []) ?? []
  if (listed.length > 1 && !product && !ambiguous.length && !refs.typed.length && !searching && u.topics.length === 1 && u.topics[0] === 'price' && u.norm.split(' ').length <= 4) {
    return done({ ...listAnswer(tc, listed, tx('Дээрх бараануудын үнэ:', 'The prices of the ones above:')), intent: 'search' })
  }
  if (u.kids) return done({ ...fallbackAnswer(tc, u, focusProduct, state), intent: 'fallback' })
  const withPolicy = (a: Answer): Answer => (u.policy && u.policy !== 'size_guide' ? { ...a, text: `${a.text}\n\n${policyAnswer(tc, u.policy).text}` } : a)
  const water = u.garments.length > 0 && !u.buy ? waterAnswer(tc, u.probe, product ? [product] : refs.typed) : null
  if (water) return done({ ...water, intent: 'product' })
  if (product && !searching) {
    const t = q.topics
    const has = (x: Topic) => t.includes(x)
    let answer: Answer
    if (has('size_advice')) answer = sizeAdviceAnswer(tc, product, measurementText(input.text))
    else if (has('compare') && candidates.length >= 2) answer = compareAnswer(tc, candidates.includes(product) ? candidates : [product, ...candidates])
    else if (has('other_color')) answer = colorsAnswer(tc, product, q, focus, now, true)
    else if (has('colors') && q.colors.length === 0) answer = colorsAnswer(tc, product, q, focus, now)
    else if (has('stock') || q.colors.length > 0 || q.sizes.length > 0 || has('other_size')) {
      answer = stockAnswer(tc, product, q, focus, now)
      if (has('price') && !answer.actions.some((a) => a.type === 'add_to_cart')) {
        const price = priceAnswer(tc, product, q, focus, now)
        answer = { ...answer, text: `${price.text.split('\n')[0]}\n${answer.text}` }
      }
    } else if (has('sizes')) answer = sizesAnswer(tc, product, q, focus, now)
    else if (has('price')) answer = priceAnswer(tc, product, q, focus, now)
    else if (has('material') || has('care') || has('fit') || has('description')) answer = factsAnswer(tc, product, q, focus, now)
    else if (has('images')) answer = imagesAnswer(product, tc)
    else if (has('recommend') && input.askAi) {
      const ai = await aiAnswer(input, focus)
      if (ai.answer) return done({ ...ai.answer, intent: 'recommendation', mode: 'ai', ai: ai.ai })
      answer = priceAnswer(tc, product, q, focus, now)
    }
    else {
      // Just the product's name: price and what is in stock.
      const price = priceAnswer(tc, product, q, focus, now)
      const stock = stockAnswer(tc, product, q, focus, now)
      answer = { ...stock, text: `${price.text.split('\n')[0]}\n${stock.text}`, events: ['product_answer'] }
    }
    return done({ ...withPolicy(answer), intent: 'product' })
  }
  if (ambiguous.length > 1 && !searching) {
    if (q.topics.includes('compare')) return done({ ...compareAnswer(tc, ambiguous), intent: 'product' })
    // A colour/size question over a few listed products: answer it for each of them.
    if ((q.colors.length > 0 || q.sizes.length > 0) && ambiguous.length <= 3) {
      const parts = ambiguous.map((p) => stockAnswer(tc, p, q, focus, now))
      return done({
        text: parts.map((a) => a.text).join('\n\n'),
        productIds: ambiguous.map((p) => p.id),
        actions: parts
          .flatMap((a, i) => a.actions.filter((x) => x.type === 'add_to_cart').map((x) => ({ ...x, label: `${x.label} · ${ambiguous[i].name}` })))
          .slice(0, 3),
        suggestions: tx(['Авъя', 'Хүргэлт хэд хоног вэ?'], ['I will take it', 'How many days is delivery?']),
        events: ['variant_check'],
        candidates: ambiguous.map((p) => p.id),
        intent: 'product',
      })
    }
    return done({ ...listAnswer(tc, ambiguous, tx('Аль барааны талаар асууж байна вэ?', 'Which product do you mean?')), intent: 'clarify', events: ['clarify'] })
  }
  if (q.topics.includes('compare') && candidates.length >= 2) return done({ ...compareAnswer(tc, candidates), intent: 'product' })
  if (q.topics.includes('size_advice')) return done({ ...sizeAdviceAnswer(tc, focusProduct, measurementText(input.text)), intent: 'product' })

  // ── 6. Search / browse ──
  const filtersGiven = u.garments.length > 0 || u.maxPrice !== null || u.minPrice !== null || u.colors.length > 0 || u.sizes.length > 0 || u.tags.length > 0 || u.audience !== null || u.cheapest || u.priciest
  if (filtersGiven && (searching || u.topics.includes('stock') || u.topics.includes('recommend') || !asksAboutProduct || u.garments.length > 0 || u.sizes.length > 0)) {
    const result = search(tc, u, refs.typed, refs.named)
    if (result) return done({ ...result, intent: 'search' })
  }
  if (u.catalogQuestion) {
    const cats = listCategories(tc).filter((c) => c.productCount > 0)
    return done({
      ...empty,
      text: en
        ? `We have ${catalog.length} products in ${cats.length} categories:\n${cats.map((c) => `- [${c.name}](/shop/${c.slug}) — ${c.productCount} product${c.productCount === 1 ? '' : 's'}${c.priceFrom ? `, from ${money(c.priceFrom)}` : ''}`).join('\n')}\nWhich kind are you interested in?`
        : `Манайд ${catalog.length} бараа ${cats.length} ангилалд байна:\n${cats.map((c) => `- [${c.name}](/shop/${c.slug}) — ${c.productCount} бараа${c.priceFrom ? `, ${money(c.priceFrom)}-өөс` : ''}`).join('\n')}\nАль төрлийг сонирхож байна вэ?`,
      intent: 'catalog',
      events: ['search'],
      suggestions: tx(['Ямар hoodie байна?', 'Өвөлд ямар хувцас тохирох вэ?'], ['What hoodies do you have?', 'What should I wear in winter?']),
    })
  }

  // ── 7. AI ──
  if (input.askAi) {
    const ai = await aiAnswer(input, focus)
    if (ai.answer) return done({ ...ai.answer, intent: u.topics.includes('recommend') ? 'recommendation' : 'ai', mode: 'ai', ai: ai.ai })
    // The model's reply failed the fact check, or the call failed: the rules answer instead.
    const fallback = fallbackAnswer(tc, u, focusProduct, state)
    return done({ ...fallback, intent: 'fallback', ai: ai.ai, aiError: ai.error, events: [...fallback.events, ai.error ? 'ai_error' : 'ai_rejected'] })
  }
  if (u.topics.includes('recommend')) {
    const featured = sortCatalog(catalog, 'featured').slice(0, 6)
    return done({ ...listAnswer(tc, featured, tx('Одоогоор онцолж буй бараанууд (дэлгүүрийн сонголтоор):', 'Featured products right now (the shop’s own picks):')), intent: 'recommendation', events: ['recommendation', 'search'] })
  }

  // ── 8. Fallback ──
  return done({ ...fallbackAnswer(tc, u, focusProduct, state), intent: 'fallback' })
}

async function aiAnswer(input: TurnInput, focus: Focus | null): Promise<{ answer: Answer | null; ai: AiResult | null; error: string | null }> {
  if (!input.askAi) return { answer: null, ai: null, error: null }
  try {
    const memory = memoryNote(input.tc, { focusProductId: focus?.productId, colorId: focus?.colorId, size: focus?.size, pageSlug: input.pageSlug })
    const history = [
      ...input.history.slice(-9).map((m) => ({ role: m.role, content: m.text.slice(0, 1200) })),
      { role: 'user' as const, content: input.text.slice(0, 1200) },
    ]
    const ai = await input.askAi({ memory, history })
    if (!ai.text) return { answer: null, ai, error: null }
    const products = [...new Set(ai.slugs)].map((s) => input.tc.catalog.find((p) => p.slug === s)).filter((p): p is CatalogProduct => !!p)
    return {
      answer: {
        text: ai.text,
        productIds: products.slice(0, 4).map((p) => p.id),
        actions: [],
        suggestions: [],
        events: ['ai_reply'],
        focus: products.length === 1 ? { productId: products[0].id, at: input.now } : undefined,
        candidates: products.length > 1 ? products.slice(0, 6).map((p) => p.id) : undefined,
      },
      ai,
      error: null,
    }
  } catch (err) {
    return { answer: null, ai: null, error: err instanceof Error ? err.message.slice(0, 200) : 'AI error' }
  }
}

/** Products matching type, price, colour/size (same in-stock variant), season and audience. */
function search(tc: ToolContext, u: Understood, typed: CatalogProduct[], named: CatalogProduct[]): Answer | null {
  const en = tc.lang === 'en'
  const tx = <T,>(mn: T, enText: T): T => (en ? enText : mn)
  // A kind of garment the shop does not carry ("даашинз"): never list everything under that name —
  // the not-in-catalogue answer says so instead.
  if (u.garments.length > 0 && typed.length === 0 && named.length <= 1) return null
  let pool = typed.length ? typed : named.length > 1 ? named : tc.catalog
  const notes: string[] = []
  if (u.maxPrice !== null) pool = pool.filter((p) => p.minPrice <= u.maxPrice!)
  if (u.minPrice !== null) pool = pool.filter((p) => p.maxPrice >= u.minPrice!)
  if (u.audience) pool = pool.filter((p) => p.audience === u.audience || p.audience === 'unisex')
  // A grown-up's list never opens with the baby shoes.
  if (u.audience && !u.kids && pool.some((p) => p.categorySlug !== 'kids')) pool = pool.filter((p) => p.categorySlug !== 'kids')
  const tags = u.tags.filter((t) => t in TAG_LABELS)
  if (tags.length) {
    const tagged = pool.filter((p) => tags.some((t) => p.tags.includes(t)))
    if (tagged.length) pool = tagged
    else notes.push(en ? `no products tagged ${tags.map((t) => TAG_LABELS_EN[t] ?? t).join(', ')} match this filter` : `${tags.map((t) => TAG_LABELS[t].toLowerCase()).join(', ')} гэж тэмдэглэсэн бараа энэ шүүлтүүрт алга`)
  }
  const hues = new Set(u.colors.map((c) => c.hue))
  if (hues.size || u.sizes.length) {
    pool = pool.filter((p) =>
      p.variants.some((v) => {
        if (!v.isActive || v.stock <= 0) return false
        if (u.sizes.length && !u.sizes.includes(v.size)) return false
        const color = p.colors.find((c) => c.id === v.colorId)
        return !hues.size || (!!color && [...huesOfColor(color)].some((h) => hues.has(h)))
      }),
    )
  }
  const type = u.garments.map((g) => g.word).join(', ')
  const parts = en
    ? [
        u.audience === 'women' ? "women's" : u.audience === 'men' ? "men's" : '',
        u.colors.length ? [...hues].map((h) => HUE_LABELS_EN[h]).join('/') : '',
        tags.length && !notes.length ? tags.map((t) => TAG_LABELS_EN[t] ?? t).join(', ') : '',
        type || 'products',
        u.sizes.length ? `available in size ${u.sizes.map((s) => (s === 'ONE SIZE' ? 'One size' : s)).join('/')}` : '',
      ].filter(Boolean)
    : [
        u.colors.length ? `${[...hues].map((h) => HUE_LABELS[h]).join('/')} өнгөтэй` : '',
        u.sizes.length ? `${u.sizes.map(sizeLabel).join('/')} хэмжээтэй бэлэн` : '',
        u.audience === 'women' ? 'эмэгтэй' : u.audience === 'men' ? 'эрэгтэй' : '',
        tags.length && !notes.length ? tagWords(tags) : '',
        type || 'бараа',
      ].filter(Boolean)
  const limit = en
    ? u.maxPrice !== null ? ` under ${money(u.maxPrice)}` : u.minPrice !== null ? ` over ${money(u.minPrice)}` : ''
    : u.maxPrice !== null ? `${money(u.maxPrice)}-өөс доош ` : u.minPrice !== null ? `${money(u.minPrice)}-өөс дээш ` : ''
  const described = en ? `${parts.join(' ')}${limit}` : `${limit}${parts.join(' ')}`
  if (pool.length === 0) {
    const base = typed.length ? typed : tc.catalog
    const cheapest = [...base].sort((a, b) => a.minPrice - b.minPrice)[0]
    // Only the colour is missing: the ones there are, so the next question has something to go on.
    if (typed.length && hues.size && !u.sizes.length && u.maxPrice === null && u.minPrice === null) {
      return { ...listAnswer(tc, typed, en ? `Sorry, no ${described} right now. What we have:` : `Уучлаарай, ${described} алга. Байгаа нь:`), events: ['search', 'not_in_catalogue'] }
    }
    const sizes = u.sizes.length ? sizesOf(base) : []
    return {
      text: en
        ? `Sorry, I could not find ${described} right now.${cheapest && u.maxPrice !== null ? ` The cheapest is ${link(cheapest)} — ${money(cheapest.minPrice)}.` : ''} ${sizes.length ? `Sizes we have: ${sizes.join(', ')}.` : 'Would you like to change the filter?'}`
        : `Уучлаарай, ${described} одоогоор олдсонгүй.${cheapest && u.maxPrice !== null ? ` Хамгийн хямд нь ${link(cheapest)} — ${money(cheapest.minPrice)}.` : ''} ${sizes.length ? `Байгаа хэмжээ: ${sizes.join(', ')}.` : 'Өөр өнгө, үнэ, төрлөөр асуугаад үзээрэй.'}`,
      productIds: cheapest && u.maxPrice !== null ? [cheapest.id] : [],
      actions: [{ type: 'link', href: '/shop', label: tx('Бүх бараа', 'All products') }],
      suggestions: [tx('Ямар бараа байна?', 'What do you sell?')],
      events: ['search', 'not_in_catalogue'],
    }
  }
  if (u.cheapest || u.priciest) {
    pool = [...pool].sort((a, b) => {
      // Test prices tie often; the normal price then decides.
      const dir = u.cheapest ? 1 : -1
      return dir * (a.minPrice - b.minPrice || (a.normalPrice ?? a.minPrice) - (b.normalPrice ?? b.minPrice))
    })
  }
  const heading = u.cheapest
    ? tx(`Хамгийн хямд нь: ${link(pool[0])} — **${money(pool[0].minPrice)}**.`, `The cheapest is ${link(pool[0])} — **${money(pool[0].minPrice)}**.`)
    : u.priciest
      ? tx(`Хамгийн үнэтэй нь: ${link(pool[0])} — **${money(pool[0].minPrice)}**.`, `The most expensive is ${link(pool[0])} — **${money(pool[0].minPrice)}**.`)
      : `${described.charAt(0).toUpperCase()}${described.slice(1)} (${pool.length}):`
  const list = listAnswer(tc, pool, `${heading}${notes.length ? `\n(${notes.join('; ')})` : ''}`)
  return { ...list, events: u.topics.includes('recommend') ? ['recommendation', 'search'] : ['search'] }
}

function fallbackAnswer(tc: ToolContext, u: Understood, focusProduct: CatalogProduct | null, state: ChatState): Answer {
  const en = tc.lang === 'en'
  const tx = <T,>(mn: T, enText: T): T => (en ? enText : mn)
  const again = (state.unanswered ?? 0) >= 1
  const looksLikeProduct = u.buy || u.topics.includes('stock') || u.topics.includes('price')
  const lines = [
    looksLikeProduct
      ? tx('Уучлаарай, ийм бараа манай сангаас олдсонгүй.', 'Sorry, I could not find that product in our catalogue.')
      : tx('Уучлаарай, энэ асуултад дэлгүүрийн сангаас баттай хариулт олдсонгүй — таамаглаж хэлэхгүй.', 'Sorry, I could not find a reliable answer to that in the shop database, and I will not guess.'),
    looksLikeProduct ? tx(`Манайд: ${tc.categories.map((c) => c.name.toLowerCase()).join(', ')} байна.`, `We carry: ${tc.categories.map((c) => c.name.toLowerCase()).join(', ')}.`) : '',
    focusProduct
      ? tx(`${link(focusProduct)}-ийн үнэ, өнгө, хэмжээ, үлдэгдэл, материалын талаар асууж болно.`, `You can ask about the price, colours, sizes, stock and material of ${link(focusProduct)}.`)
      : tx('Бараа, өнгө, хэмжээ, үлдэгдэл, үнэ, хүргэлт, буцаалтын талаар асууж болно.', 'You can ask about products, colours, sizes, stock, prices, delivery and returns.'),
    again ? tx('Хүн хэрэгтэй бол «ажилтантай холбогдох» гэж бичээрэй — яриаг ажилтанд шилжүүлнэ.', 'If you need a person, write "talk to a person" and I will hand this chat over to staff.') : '',
  ].filter(Boolean)
  const human = tx('Ажилтантай холбогдох', 'Talk to a person')
  return {
    text: lines.join('\n'),
    productIds: [],
    actions: [],
    suggestions: again ? [human, tx('Ямар бараа байна?', 'What do you sell?')] : [tx('Ямар бараа байна?', 'What do you sell?'), tx('Хүргэлт хэд хоног вэ?', 'How many days is delivery?'), human],
    events: looksLikeProduct ? ['unanswered', 'not_in_catalogue'] : ['unanswered'],
  }
}
