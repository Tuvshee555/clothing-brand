import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TEST_PERSON, testPriceFor } from '@/lib/test-shop'
import * as t from '@/server/db/schema'
import { loadCatalog } from '@/server/queries/catalog'
import { applyTestPrices } from '@/server/seed/test-prices'
import { addToCart, getCartView } from '@/server/services/cart'
import { placeOrder } from '@/server/services/checkout'
import { saveVisitorPrice } from '@/server/services/demo-prices'
import { ensureQpayInvoice, findCustomerOrder, lookupOrder, simulateQpayPayment, verifyQpayPayment } from '@/server/services/orders'
import { checkoutDetails, createTestDb, ctx, demoActor, ownerActor, visitor, type TestDb } from './helpers'

let db: TestDb
let cleanup: () => Promise<void>
let ordersBefore: { number: string; total: number }[]
const orderTotals = () => db.select({ number: t.orders.number, total: t.orders.total }).from(t.orders).orderBy(t.orders.number)

beforeAll(async () => {
  ;({ db, cleanup } = await createTestDb())
  ordersBefore = await orderTotals()
  await applyTestPrices(db)
})
afterAll(() => cleanup())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function order(visitorKey: string, details: Partial<typeof checkoutDetails> = {}) {
  const [product] = await loadCatalog(db)
  const variant = product.variants.find((v) => v.stock > 1)!
  await addToCart(db, visitorKey, { variantId: variant.id, quantity: 1 })
  const placed = await placeOrder(ctx(db), visitorKey, { ...checkoutDetails, ...details })
  return (await findCustomerOrder(db, placed.number, { visitorKey }))!
}

describe('test prices', () => {
  it('gives every product a test price, one per product, and keeps the normal price beside it', async () => {
    const catalog = await loadCatalog(db)
    expect(catalog.length).toBeGreaterThan(10)
    for (const p of catalog) {
      expect([50, 100, 200, 300, 500]).toContain(p.basePrice)
      expect(p.minPrice).toBe(p.maxPrice)
      expect(p.normalPrice).toBeGreaterThanOrEqual(10_000)
      expect(p.basePrice).toBe(testPriceFor(p.normalPrice!))
    }
  })

  it('makes delivery free and leaves placed orders as they were', async () => {
    for (const m of await db.select().from(t.shippingMethods)) expect(m).toMatchObject({ fee: 0, freeThreshold: null })
    expect(await orderTotals()).toEqual(ordersBefore)
  })

  it('runs once: a price the owner sets later stays', async () => {
    const [p] = await loadCatalog(db)
    await db.update(t.products).set({ basePrice: 150 }).where(eq(t.products.id, p.id))
    expect(await applyTestPrices(db)).toMatch(/already/)
    expect((await loadCatalog(db, { productIds: [p.id] }))[0].basePrice).toBe(150)
    await db.update(t.products).set({ basePrice: p.basePrice }).where(eq(t.products.id, p.id))
  })
})

describe('a price changed in the demo admin', () => {
  it('counts in that browser’s cart and order, and nowhere else', async () => {
    const [mine, other] = [visitor(), visitor()]
    const [p] = await loadCatalog(db)
    const variant = p.variants.find((v) => v.stock > 2)!
    await saveVisitorPrice({ ...ctx(db), actor: await demoActor(db, mine) }, { productId: p.id, price: 120 })
    for (const v of [mine, other]) await addToCart(db, v, { variantId: variant.id, quantity: 1 })
    expect((await getCartView(db, mine)).subtotal).toBe(120)
    expect((await getCartView(db, other)).subtotal).toBe(p.basePrice)
    expect((await placeOrder(ctx(db), mine, checkoutDetails)).total).toBe(120)
    expect((await loadCatalog(db, { productIds: [p.id] }))[0].basePrice).toBe(p.basePrice)
  })

  it('is only for the demo visitor, and must be a price', async () => {
    const [p] = await loadCatalog(db)
    await expect(saveVisitorPrice({ ...ctx(db), actor: await ownerActor(db) }, { productId: p.id, price: 120 })).rejects.toThrow()
    await expect(saveVisitorPrice({ ...ctx(db), actor: await demoActor(db, visitor()) }, { productId: p.id, price: 0 })).rejects.toThrow()
  })
})

describe('the shared test person', () => {
  it('cannot be used to open someone else’s order by number and phone', async () => {
    const mine = visitor()
    const placed = await order(mine, { name: TEST_PERSON.name, phone: TEST_PERSON.phone })
    expect(await lookupOrder(db, placed.number, TEST_PERSON.phone, new Date())).toBeNull()
    expect(await lookupOrder(db, placed.number, TEST_PERSON.phone, new Date(), visitor())).toBeNull()
    expect(await lookupOrder(db, placed.number, TEST_PERSON.phone, new Date(), mine)).toMatchObject({ number: placed.number })
  })
})

describe('real payment through the door', () => {
  const REF = 'abcdefghijklmnopqrstuvwx'
  /** Stands in for the door; `answers` maps the method to what it says. */
  function door(answers: { POST: unknown; GET?: unknown }) {
    const calls: { url: string; body: unknown }[] = []
    vi.stubEnv('SAMPLE_PAY_URL', 'https://door.test/pay')
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      const answer = init?.method === 'POST' ? answers.POST : answers.GET
      if (answer instanceof Error) throw answer
      return Response.json(answer)
    })
    return calls
  }
  const invoice = (amount: number) => ({ on: true, ref: REF, amount, qrImage: 'iVBORw0KGgo=', qrText: 'q', links: [{ name: 'Хаан банк', link: 'khanbank://q?x=1', logo: 'https://qpay.mn/k.png' }, { name: 'x', link: 'javascript:alert(1)' }] })

  it('is never asked outside production', async () => {
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)
    const v = visitor()
    expect(await ensureQpayInvoice(db, await order(v), 'http://t')).toMatchObject({ isSimulated: true, mode: 'mock' })
    expect(fetched).not.toHaveBeenCalled()
  })

  it.each([
    ['closed', { on: false }],
    ['failing', new Error('down')],
    ['asking another amount', { ...invoice(1), amount: 1 }],
  ])('%s: the marked simulation stays', async (_name, answer) => {
    door({ POST: answer })
    const v = visitor()
    const placed = await order(v)
    expect(await ensureQpayInvoice(db, placed, 'http://t')).toMatchObject({ isSimulated: true, mode: 'mock' })
    await simulateQpayPayment(ctx(db), placed.number, { visitorKey: v })
    expect(await findCustomerOrder(db, placed.number, { visitorKey: v })).toMatchObject({ paymentStatus: 'simulated', status: 'confirmed' })
  })

  it('open: asks for the order’s own total, and only the door’s answer makes the order paid', async () => {
    const v = visitor()
    const placed = await order(v)
    const answers = { POST: invoice(placed.total), GET: { paid: false } as unknown }
    const calls = door(answers)
    const payment = (await ensureQpayInvoice(db, placed, 'http://t'))!
    expect(calls[0]).toEqual({ url: 'https://door.test/pay', body: { shop: expect.any(String), amount: placed.total } })
    expect(payment).toMatchObject({ provider: 'ursgal', isSimulated: false, amount: placed.total, providerInvoiceId: REF })
    expect(payment.links).toEqual([{ name: 'Хаан банк', link: 'khanbank://q?x=1', logo: 'https://qpay.mn/k.png' }])

    expect(await verifyQpayPayment(ctx(db), placed.number)).toBe('unpaid')
    expect(await findCustomerOrder(db, placed.number, { visitorKey: v })).toMatchObject({ paymentStatus: 'unpaid' })
    answers.GET = { paid: true, amount: placed.total }
    expect(await verifyQpayPayment(ctx(db), placed.number)).toBe('paid')
    expect(calls.at(-1)!.url).toBe(`https://door.test/pay/${REF}`)
    expect(await findCustomerOrder(db, placed.number, { visitorKey: v })).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' })
  })

  it('open: «Мөнгө төлөхгүйгээр үзэх» goes on as a sample, but a real payment already made wins', async () => {
    const answers = { POST: {} as unknown, GET: { paid: false } as unknown }
    door(answers)
    const v = visitor()
    const free = await order(v)
    answers.POST = invoice(free.total)
    await ensureQpayInvoice(db, free, 'http://t')
    await simulateQpayPayment(ctx(db), free.number, { visitorKey: v })
    expect(await findCustomerOrder(db, free.number, { visitorKey: v })).toMatchObject({ paymentStatus: 'simulated', status: 'confirmed' })
    const rows = await db.select().from(t.payments).where(eq(t.payments.orderId, free.id))
    expect(rows.map((p) => [p.provider, p.status, p.isSimulated]).sort()).toEqual([['qpay', 'paid', true], ['ursgal', 'cancelled', false]])

    const paid = await order(v)
    answers.POST = invoice(paid.total)
    await ensureQpayInvoice(db, paid, 'http://t')
    answers.GET = { paid: true, amount: paid.total }
    await simulateQpayPayment(ctx(db), paid.number, { visitorKey: v })
    expect(await findCustomerOrder(db, paid.number, { visitorKey: v })).toMatchObject({ paymentStatus: 'paid' })
  })
})
