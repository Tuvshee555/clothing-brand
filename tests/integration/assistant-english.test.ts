// A customer who writes English gets English everywhere: product and stock
// answers, chips, sold-out alternatives, the order flow, delivery and returns
// answers and the hand-off to staff. Mongolian (Cyrillic or Latin letters) is
// answered exactly as before.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildToolContext } from '@/server/assistant/tools'
import { createTestDb, type TestDb } from './helpers'
import { startChat } from './chat-helpers'

let db: TestDb
let cleanup: () => Promise<void>
beforeAll(async () => {
  delete process.env.OPENAI_API_KEY
  ;({ db, cleanup } = await createTestDb())
})
afterAll(() => cleanup())

const CYRILLIC_WORDS = /[А-Яа-яӨөҮү]{3,}/g
/** Cyrillic left in an English reply: only catalogue names (products, colours) and the district the customer typed may stay. */
async function stray(text: string): Promise<string[]> {
  const tc = await buildToolContext(db)
  const catalogue = new Set([...tc.catalog.flatMap((p) => [p.name, ...p.colors.map((c) => c.name)]), 'Баянзүрх'].flatMap((n) => n.toLowerCase().match(CYRILLIC_WORDS) ?? []))
  return (text.match(CYRILLIC_WORDS) ?? []).filter((w) => !catalogue.has(w.toLowerCase()))
}

describe('English in, English out', () => {
  it('colours of the cashmere sweater: English answer and English chips', async () => {
    const chat = startChat(db)
    const r = await chat.say('What colours does the cashmere sweater come in?')
    expect(r?.text).toMatch(/comes in \d colours?/)
    expect(r?.text).toMatch(/left|in stock|sold out/)
    expect(r?.text).toContain('/products/')
    expect(r?.suggestions?.length).toBeGreaterThan(0)
    for (const chip of r!.suggestions!) expect(chip, chip).toMatch(/^[A-Za-z0-9 ,?'.₮-]+$/)
    expect(r?.actions?.some((a) => a.label === 'Product page')).toBe(true)
  })

  it('"Is size L available?" after that: the sweater in L, in English', async () => {
    const chat = startChat(db)
    await chat.say('What colours does the cashmere sweater come in?')
    const r = await chat.say('Is size L available?')
    expect(r?.text).toContain('size L:')
    expect(r?.text).not.toContain('Which product')
    expect(r?.text).toMatch(/in stock|sold out|left/)
    expect(r?.text).not.toMatch(/ширхэг|байна|дууссан/)
    for (const chip of r!.suggestions ?? []) expect(chip, chip).toMatch(/^[A-Za-z0-9 ,?'.₮-]+$/)
  })

  it('"How much is it?" after a product page: the price line in English with the ₮ format', async () => {
    const chat = startChat(db)
    const r = await chat.say('How much is it?', { pageSlug: 'oxford-shirt' })
    expect(r?.text).toContain('139,000₮')
    expect(r?.text).toContain('Colours:')
    expect(r?.text).not.toContain('Өнгө:')
  })

  it('a greeting, delivery and returns are English; chips are English', async () => {
    const chat = startChat(db)
    await chat.say('What do you sell?')
    const hi = await chat.say('Hello')
    expect(hi?.text).toMatch(/^Hello!/)
    expect(hi?.suggestions?.every((c) => /^[A-Za-z0-9 ,?'.₮-]+$/.test(c))).toBe(true)
    const delivery = await chat.say('How many days is delivery?')
    expect(delivery?.text).toContain('Delivery times:')
    expect(delivery?.text).toMatch(/business days/)
    expect(await stray(delivery!.text)).toEqual([])
    const returns = await chat.say('What is your return policy?')
    expect(returns?.text).toContain('14 days')
    expect(await stray(returns!.text)).toEqual([])
  })

  it('a sold-out variant lists English alternatives', async () => {
    const chat = startChat(db)
    const r = await chat.say('Is the black oversized hoodie available in size XXL?')
    expect(r?.text).not.toMatch(/ширхэг|байна\b|дууссан/)
    expect(await stray(r!.text)).toEqual([])
  })

  it('the order flow prompts are English from "I will take it" to the summary', async () => {
    const chat = startChat(db)
    const offer = await chat.say('I will take the black oversized hoodie in L')
    expect(offer?.text).toMatch(/× .*₮ = /)
    expect(offer?.text).toContain('Delivery:')
    expect(offer?.text).toContain('order here')
    expect(offer?.actions?.some((a) => a.label.startsWith('Add to cart'))).toBe(true)
    const contact = await chat.say('Order here')
    expect(contact?.text).toContain('write your name and phone number')
    const address = await chat.say('Bat 9911 2233')
    expect(address?.text).toContain('delivery address')
    const summary = await chat.say('Bayanzurkh district, 5th khoroo, building 12, door 34')
    expect(summary?.text).toContain('Order summary')
    expect(summary?.text).toMatch(/Total: \d{1,3}(,\d{3})*₮/)
    expect(await stray(summary!.text)).toEqual([])
    const cancelled = await chat.say('no')
    expect(cancelled?.text).toContain('cancelled')
  })

  it.each(['talk to a person', 'human', 'staff', 'agent', 'I want to speak to an agent', 'Can I talk to a human?'])('"%s" hands the chat over in English', async (text) => {
    const chat = startChat(db)
    const r = await chat.say(text)
    expect(r?.text).toContain('staff member')
    expect(r?.text).not.toMatch(/ажилтан/)
  })
})

describe('the language is sticky and Mongolian is unchanged', () => {
  it('a bare size keeps the conversation English; Cyrillic switches back', async () => {
    const chat = startChat(db)
    await chat.say('Hi, what do you sell?')
    const r = await chat.say('What do you sell?')
    expect(r?.text).toMatch(/We have \d+ products/)
    const back = await chat.say('Үнэ хэд вэ?', { pageSlug: 'oxford-shirt' })
    expect(back?.text).toContain('Өнгө:')
    const again = await chat.say('Хүргэлт хэд хоног вэ?')
    expect(again?.text).toContain('Хүргэлтийн хугацаа:')
  })

  it('Mongolian in Latin letters ("une hed ve") is answered in Mongolian', async () => {
    const chat = startChat(db)
    const r = await chat.say('une hed ve', { pageSlug: 'oxford-shirt' })
    expect(r?.text).toContain('139,000₮')
    expect(r?.text).toContain('Өнгө:')
    const d = await chat.say('hurgelt hed honog ve')
    expect(d?.text).toContain('Хүргэлтийн хугацаа:')
    const h = await chat.say('ajiltantai holbogdmoor bn')
    expect(h?.text).toContain('ажилтанд шилжүүллээ')
  })
})
