import { eq, ne } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as t from '@/server/db/schema'
import { addToCart } from '@/server/services/cart'
import { placeOrder } from '@/server/services/checkout'
import { refreshSampleDates } from '@/server/services/sample-dates'
import { checkoutDetails, createTestDb, ctx, variant, visitor, type TestDb } from './helpers'

let db: TestDb
let cleanup: () => Promise<void>
beforeAll(async () => {
  ;({ db, cleanup } = await createTestDb())
})
afterAll(() => cleanup())

const DAY = 86_400_000
/** Ulaanbaatar calendar day (UTC+8). */
const day = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)
const samples = () => db.select().from(t.orders).where(eq(t.orders.source, 'seed'))

describe('sample dates', () => {
  it.each([
    ['at midday', 50 * DAY],
    ['just after midnight', 90 * DAY],
    ['late in the evening', 140 * DAY],
  ])('%s, weeks after the seed, the shop looks open today', async (name, later) => {
    const hour = name === 'at midday' ? 4 : name === 'just after midnight' ? 16.05 : 15.5
    const now = new Date(Math.floor((Date.now() + later) / DAY) * DAY + hour * 3_600_000)
    expect(await refreshSampleDates(db, now)).toBe(true)
    const orders = await samples()
    expect(orders.filter((o) => day(o.placedAt) === day(now))).toHaveLength(2)
    const days = new Set(orders.map((o) => day(o.placedAt)))
    expect(days.size).toBeGreaterThanOrEqual(12)
    for (const o of orders) {
      expect(now.getTime() - o.placedAt.getTime()).toBeLessThan(14 * DAY)
      for (const at of [o.placedAt, o.confirmedAt, o.shippedAt, o.deliveredAt, o.cancelledAt]) if (at) expect(at.getTime()).toBeLessThanOrEqual(now.getTime())
      if (o.deliveredAt) expect(o.deliveredAt.getTime()).toBeGreaterThan(o.placedAt.getTime())
    }
    // Newest order, newest number.
    const byDate = [...orders].sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime()).map((o) => o.number)
    expect(byDate).toEqual([...byDate].sort().reverse())
    // Within the same hours nothing is written again.
    expect(await refreshSampleDates(db, new Date(now.getTime() + 60_000))).toBe(false)
  })

  it('never moves what a visitor did', async () => {
    const key = visitor()
    await addToCart(db, key, { variantId: (await variant(db, 'oversized-hoodie', 'black', 'L')).id, quantity: 1 })
    await placeOrder(ctx(db), key, checkoutDetails)
    const mine = () => db.select({ at: t.orders.placedAt }).from(t.orders).where(ne(t.orders.source, 'seed'))
    const before = await mine()
    expect(await refreshSampleDates(db, new Date(Date.now() + 200 * DAY))).toBe(true)
    expect(await mine()).toEqual(before)
  })
})
