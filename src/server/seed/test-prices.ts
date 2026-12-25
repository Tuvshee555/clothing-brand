// Turns the demo catalogue into a shop people can really try: every demo product gets a test
// price of 50–500₮ and keeps its realistic price as the normal (crossed-out) price, delivery
// becomes free, and the announcement and help pages say so.
//
// Runs once per database: the `test_prices` settings row marks it done and keeps the old
// delivery fees and texts, so nothing the owner edits later in /admin is overwritten and the
// old values can be read back. Existing orders keep the amounts they were placed with.
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Policies, StoreInfo } from '@/lib/settings'
import { testPriceFor } from '@/lib/test-shop'
import type { Database } from '@/server/db/client'
import * as t from '@/server/db/schema'
import { TEST_ANNOUNCEMENT, TEST_POLICIES } from './content'

export const TEST_PRICES_KEY = 'test_prices'

export async function applyTestPrices(db: Database, now = new Date()): Promise<string> {
  return db.transaction(async (tx) => {
    const [done] = await tx.select({ key: t.settings.key }).from(t.settings).where(eq(t.settings.key, TEST_PRICES_KEY)).limit(1)
    if (done) return 'test prices: already applied'

    const products = await tx
      .select({ id: t.products.id, slug: t.products.slug, basePrice: t.products.basePrice })
      .from(t.products)
      .where(and(eq(t.products.isDemo, true), isNull(t.products.normalPrice)))
    for (const p of products) {
      const own = and(eq(t.productVariants.productId, p.id), isNotNull(t.productVariants.priceOverride))
      const overrides = await tx.select({ id: t.productVariants.id, price: t.productVariants.priceOverride }).from(t.productVariants).where(own)
      for (const v of overrides) {
        // One test price for the whole product; a dearer size keeps only its own normal price.
        await tx.update(t.productVariants).set({ normalPrice: v.price, priceOverride: null }).where(eq(t.productVariants.id, v.id))
      }
      await tx.update(t.products).set({ normalPrice: p.basePrice, basePrice: testPriceFor(p.basePrice) }).where(eq(t.products.id, p.id))
    }

    const shipping = await tx
      .select({ code: t.shippingMethods.code, fee: t.shippingMethods.fee, freeThreshold: t.shippingMethods.freeThreshold })
      .from(t.shippingMethods)
    await tx.update(t.shippingMethods).set({ fee: 0, freeThreshold: null })

    const read = async (key: string) => (await tx.select({ value: t.settings.value }).from(t.settings).where(eq(t.settings.key, key)).limit(1))[0]?.value
    const store = (await read('store')) as StoreInfo | undefined
    const policies = (await read('policies')) as Policies | undefined
    if (store) await tx.update(t.settings).set({ value: { ...store, announcement: TEST_ANNOUNCEMENT } }).where(eq(t.settings.key, 'store'))
    if (policies) await tx.update(t.settings).set({ value: { ...policies, ...TEST_POLICIES } }).where(eq(t.settings.key, 'policies'))

    await tx.insert(t.settings).values({
      key: TEST_PRICES_KEY,
      value: { appliedAt: now.toISOString(), products: products.length, before: { shipping, announcement: store?.announcement ?? null, policies: policies ?? null } },
    })
    return `test prices: ${products.length} products`
  })
}
