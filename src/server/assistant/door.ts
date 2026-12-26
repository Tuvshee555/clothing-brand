// The smart answer for questions the shop's own rules cannot take, through Ursgal Digital's one door.
// This shop holds no model key: it sends the customer's words and the last turns, and the door answers
// from its own copy of the shop's facts. On any doubt (door closed, error, slow) the rules' answer stays.
//
// Used on the production deployment. Elsewhere (local server, tests) the door is left alone unless
// SAMPLE_ANSWER_URL points at a stub.
import { readDraft } from './purchase'
import type { TurnInput, TurnOutput } from './turn'
import { understand } from './understand'

const DOOR_URL = 'https://www.ursgaldigital.com/api/jishee/answer'
/** This shop's id at the door. */
const SHOP = 'manan'
const TIMEOUT_MS = 14_000
const MAX_TEXT = 900

export interface DoorAnswer {
  /** Plain text: shown as it is, never as HTML. */
  text: string
  /** Product names the answer is about. */
  items: string[]
}

export type AskDoor = (question: { text: string; history: TurnInput['history'] }) => Promise<DoorAnswer | null>

/** The door, or null where this shop must not use it. */
export function doorAsk(): AskDoor | null {
  const url = process.env.SAMPLE_ANSWER_URL || (process.env.VERCEL_ENV === 'production' ? DOOR_URL : null)
  if (!url) return null
  return async ({ text, history }) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shop: SHOP, text: text.slice(0, 500), history: history.slice(-10).map((t) => ({ who: t.role === 'user' ? 'c' : 'b', text: t.text.slice(0, 600) })) }),
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const data = res.ok ? ((await res.json()) as { text?: unknown; items?: unknown } | null) : null
      if (typeof data?.text !== 'string' || !data.text.trim()) return null
      const items = Array.isArray(data.items) ? data.items.filter((i): i is string => typeof i === 'string') : []
      return { text: data.text.trim().slice(0, MAX_TEXT), items }
    } catch (err) {
      console.warn('[answer-door]', err instanceof Error ? err.name : 'error')
      return null
    }
  }
}

const UPSET = /(?<!\p{L})(?:муу|худал|луйвар|залил|хуурам|тэнэг|гомд|удаан|яагаад|ирсэнгүй|ирэхгүй|ирээгүй|эвдэр|эвдэрс|хагар|гэмт|буруу|шударга|жигш|аймар|muu|hudal|luivar|zalil|teneg|gomd|udaan|yagaad|irsengui|irehgui|evder|hagar|gemt|buruu)/iu

/** A message the rules may read only half of, even when one of them matched. */
export function needsThought(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean).length
  return words >= 8 || (text.match(/[?？]/g) ?? []).length > 1 || (words >= 4 && UPSET.test(text))
}

/** Replies that belong to an order, an order lookup or a person, never to the door. */
const BUSY_EVENT = /^(?:purchase_intent|offer|added_to_cart|chat_order|order_status|contact_left|handover|engine_error)/

/** Latin letters are mostly Mongolian here: English is what the turn says it is, or has two plain English words. */
const isEnglish = (text: string, out: TurnOutput) =>
  (out.state as { lang?: string }).lang === 'en' || (!/\p{Script=Cyrillic}/u.test(text) && (text.match(/\b(?:the|is|are|do|does|you|your|what|how|can|have|with|my|this)\b/gi)?.length ?? 0) >= 2)

/**
 * «Which product?» asked without knowing any: a wish to buy that named nothing the shop has
 * (a gift for a friend, a budget), so no order has really begun.
 */
const isBare = (input: TurnInput, out: TurnOutput) =>
  out.events.includes('purchase_intent') && out.productIds.length === 0 && !readDraft(input.state.draft, input.now)

function wantsDoor(input: TurnInput, out: TurnOutput): boolean {
  // The shop's own AI mode, when it is switched on, comes first. English stays with the rules.
  if (input.askAi || out.mode === 'ai' || isEnglish(input.text, out)) return false
  if (readDraft(input.state.draft, input.now) || input.state.pendingOrderLookup || out.handoff || out.orderNumber) return false
  const u = understand(input.text)
  if (u.phone || u.orderNumber || u.handoff) return false
  if (isBare(input, out)) return needsThought(input.text)
  if (out.state.draft || out.intent === 'order_status' || out.events.some((e) => BUSY_EVENT.test(e))) return false
  return out.events.includes('unanswered') || out.events.includes('not_in_catalogue') || needsThought(input.text)
}

/** The rules' reply, or the door's where the rules did not really know. */
export async function withDoor(input: TurnInput, out: TurnOutput): Promise<TurnOutput> {
  if (!input.askDoor || !wantsDoor(input, out)) return out
  const answer = await input.askDoor({ text: input.text, history: input.history }).catch(() => null)
  if (!answer) return out
  const named = answer.items.flatMap((name) => input.tc.catalog.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? [])
  const productIds = [...new Set(named.map((p) => p.id))].slice(0, 3)
  // The empty draft that came with «which product?» goes with that reply.
  const bare = isBare(input, out)
  return {
    ...out,
    text: answer.text.slice(0, MAX_TEXT),
    productIds,
    // The rules' buttons belonged to the rules' text.
    actions: [],
    events: [...out.events.filter((e) => e !== 'unanswered' && e !== 'not_in_catalogue' && !(bare && e === 'purchase_intent')), 'door'],
    state: {
      ...out.state,
      ...(bare ? { draft: null } : {}),
      unanswered: 0,
      ...(productIds.length === 1 ? { focus: { productId: productIds[0], at: input.now } } : {}),
      ...(productIds.length > 1 ? { candidates: { productIds, question: null, at: input.now } } : {}),
    },
  }
}
