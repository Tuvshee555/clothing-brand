// The answer door: asked only when the rules do not know, never during an order, and today's answer
// stays when it gives nothing. No paid call: the door is a stub.
import { createServer } from 'node:http'
import { afterAll, describe, expect, it } from 'vitest'
import { doorAsk, needsThought, withDoor, type AskDoor } from '@/server/assistant/door'
import type { TurnInput, TurnOutput } from '@/server/assistant/turn'

const product = { id: 'p1', name: 'Суурь хөвөн футболк' }
const input = (text: string, askDoor: AskDoor, over: Partial<TurnInput> = {}): TurnInput =>
  ({ text, askDoor, askAi: null, history: [], state: {}, now: 1_000, tc: { catalog: [product] }, ...over }) as unknown as TurnInput
const out = (over: Partial<TurnOutput> = {}): TurnOutput =>
  ({ text: 'дүрмийн хариу', intent: 'fallback', mode: 'rules', productIds: [], actions: [], suggestions: ['Яаж захиалах вэ?'], state: {}, events: ['unanswered'], handoff: null, ai: null, ...over }) as TurnOutput
const answer: AskDoor = async () => ({ text: 'Тохирох нь энэ', items: ['суурь хөвөн футболк', 'Байхгүй бараа'] })
const never: AskDoor = async () => {
  throw new Error('must not be asked')
}

describe('the answer door', () => {
  it('is asked when the rules have no answer, and its items become cards', async () => {
    const r = await withDoor(input('аавд юу авах вэ', answer), out())
    expect(r.text).toBe('Тохирох нь энэ')
    expect(r.productIds).toEqual(['p1'])
    expect(r.events).toEqual(['door'])
    expect(r.suggestions).toEqual(['Яаж захиалах вэ?'])
  })

  it('is left alone during an order, a lookup, a phone number, a hand-over or the shop AI', async () => {
    const draft = { step: 'confirm', productId: 'p1', quantity: 1, updatedAt: 1_000, at: 1_000 }
    expect((await withDoor(input('энэ хэзээ ирэх бол доо', never), out({ state: { draft } as never }))).text).toBe('дүрмийн хариу')
    for (const o of [out({ intent: 'order_status', events: ['order_status', 'unanswered'] }), out({ handoff: 'complaint' }), out({ events: ['offer'] })])
      expect((await withDoor(input('энэ хэзээ ирэх бол доо', never), o)).text).toBe('дүрмийн хариу')
    expect((await withDoor(input('99112233', never), out())).text).toBe('дүрмийн хариу')
    expect((await withDoor(input('юу', never, { askAi: (async () => null) as never }), out())).text).toBe('дүрмийн хариу')
    expect((await withDoor(input('what is this', never), out())).text).toBe('дүрмийн хариу')
  })

  it('is asked when «which product?» names no product, and the empty draft goes', async () => {
    const which = out({ intent: 'purchase', events: ['purchase_intent'], state: { draft: { id: 'd', step: 'product', quantity: 1, createdAt: 1_000, updatedAt: 1_000 } } as never })
    const r = await withDoor(input('naiz ohindoo 150 myangad beleg avmaar bn ter ni noos umsdeggui yu avah ve', answer), which)
    expect(r.text).toBe('Тохирох нь энэ')
    expect(r.state.draft).toBeNull()
    expect(r.events).toEqual(['door'])
    // A short «I want to buy», and a choice among named products, stay with the rules.
    expect((await withDoor(input('авмаар байна', never), which)).text).toBe('дүрмийн хариу')
    expect((await withDoor(input('naiz ohindoo 150 myangad hoodie avmaar bn ali ni deer ve', never), out({ intent: 'purchase', events: ['purchase_intent'], productIds: ['p1'] }))).text).toBe('дүрмийн хариу')
  })

  it('is asked about a size from height and weight', async () => {
    const r = await withDoor(input('170sm 70kg hun yamar razmer umsuh ve hoodie, ugaahad agshih uu', answer), out({ intent: 'policy', events: ['size_guide'] }))
    expect(r.text).toBe('Тохирох нь энэ')
  })

  it('keeps short answered questions with the rules', async () => {
    expect(needsThought('Хүргэлт хэд вэ?')).toBe(false)
    expect(needsThought('Үнэ нь хэд вэ? Маргааш авч болох уу?')).toBe(true)
    expect((await withDoor(input('Хүргэлт хэд вэ?', never), out({ events: ['policy:delivery'] }))).text).toBe('дүрмийн хариу')
  })

  it('falls back to today’s answer when the door gives nothing', async () => {
    expect(await withDoor(input('аавд юу авах вэ', async () => null), out())).toEqual(out())
  })

  const seen: unknown[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push(JSON.parse(body))
      res.end(req.url === '/closed' ? '{"text":null}' : JSON.stringify({ text: 'x'.repeat(2_000), items: ['a'] }))
    })
  })
  afterAll(() => void server.close())

  it('sends the shop, the text and the last turns, and caps the reply', async () => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    process.env.SAMPLE_ANSWER_URL = `${base}/answer`
    const history = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text: `${i}` }))
    const got = await doorAsk()!({ text: 'сайн уу', history })
    expect(got?.text).toHaveLength(900)
    expect(seen[0]).toMatchObject({ shop: 'manan', text: 'сайн уу' })
    expect((seen[0] as { history: unknown[] }).history).toHaveLength(10)
    process.env.SAMPLE_ANSWER_URL = `${base}/closed`
    expect(await doorAsk()!({ text: 'x', history: [] })).toBeNull()
    delete process.env.SAMPLE_ANSWER_URL
    expect(doorAsk()).toBeNull()
  })
})
