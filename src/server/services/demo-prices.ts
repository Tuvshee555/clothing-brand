// Prices a demo visitor changed in the admin («Үнэ солиод үзээрэй»). They exist only for the
// browser that changed them: its product page, cart, order and assistant use the new price,
// while the catalogue row and everyone else's shop stay as they are.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { CatalogProduct } from '@/lib/catalog-filter'
import { id, price } from '@/lib/validation/common'
import { ERR, type Actor, type ServiceContext } from '@/server/context'
import type { Database } from '@/server/db/client'
import * as t from '@/server/db/schema'

/** Product id → the price this browser set. */
export type VisitorPrices = ReadonlyMap<string, number>
const NONE: VisitorPrices = new Map()

export async function getVisitorPrices(db: Database, visitorKey: string | null): Promise<VisitorPrices> {
  if (!visitorKey) return NONE
  const rows = await db.select({ productId: t.demoPrices.productId, price: t.demoPrices.price }).from(t.demoPrices).where(eq(t.demoPrices.visitorId, visitorKey))
  return rows.length ? new Map(rows.map((r) => [r.productId, r.price])) : NONE
}

/** The same, by product slug: what the storefront's cards need. */
export async function getVisitorPricesBySlug(db: Database, visitorKey: string | null): Promise<Record<string, number>> {
  if (!visitorKey) return {}
  const rows = await db
    .select({ slug: t.products.slug, price: t.demoPrices.price })
    .from(t.demoPrices)
    .innerJoin(t.products, eq(t.products.id, t.demoPrices.productId))
    .where(eq(t.demoPrices.visitorId, visitorKey))
  return Object.fromEntries(rows.map((r) => [r.slug, r.price]))
}

export function withVisitorPrices(catalog: CatalogProduct[], prices: VisitorPrices): CatalogProduct[] {
  if (prices.size === 0) return catalog
  return catalog.map((p) => {
    const own = prices.get(p.id)
    return own === undefined ? p : { ...p, basePrice: own, minPrice: own, maxPrice: own, variants: p.variants.map((v) => ({ ...v, price: own })) }
  })
}

const input = z.object({ productId: id, price })

export async function saveVisitorPrice(ctx: ServiceContext & { actor: Actor }, raw: unknown) {
  const { productId, price: value } = input.parse(raw)
  const visitorId = ctx.actor.role === 'demo' ? ctx.actor.visitorKey : null
  if (!visitorId) throw ERR.forbidden()
  const [product] = await ctx.db.select({ basePrice: t.products.basePrice }).from(t.products).where(eq(t.products.id, productId)).limit(1)
  if (!product) throw ERR.notFound('Бараа')
  if (product.basePrice === value) {
    // Back to the shop's own price: nothing to remember.
    await ctx.db.delete(t.demoPrices).where(and(eq(t.demoPrices.visitorId, visitorId), eq(t.demoPrices.productId, productId)))
    return { price: value }
  }
  await ctx.db
    .insert(t.demoPrices)
    .values({ visitorId, productId, price: value, updatedAt: ctx.now })
    .onConflictDoUpdate({ target: [t.demoPrices.visitorId, t.demoPrices.productId], set: { price: value, updatedAt: ctx.now } })
  return { price: value }
}
