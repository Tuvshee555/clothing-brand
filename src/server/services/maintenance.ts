// Daily housekeeping for the public demo (Vercel Cron → /api/cron/maintenance):
//  0. release chat orders whose payment window passed (the assistant also does this as it runs)
//  1. cancel visitor demo orders (storefront and chat) left open > 48 h, returning their stock
//  2. top variants back up to their seeded baseline after visitor orders
//  3. anonymise visitor-entered personal details after 30 days; delete visitor chats (website,
//     Messenger, Instagram) and Meta webhook receipts after 30 days
//  4. prune expired carts, old rate-limit windows, old test chats and problem logs
// The owner's own changes are never touched; sample orders and sample chats only have their dates
// moved forward (./sample-dates), so the demo admin always shows a shop that is open today.
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { STOREFRONT_OPEN_HOURS } from '@/lib/orders'
import { ServiceError, type ServiceContext } from '@/server/context'
import * as t from '@/server/db/schema'
import { purgeReceipts } from '@/server/meta/receipts'
import { pruneRateLimits } from '@/server/security/rate-limit'
import { PRODUCTS } from '@/server/seed/catalog-data'
import { applyStockChange } from './inventory'
import { releaseExpiredChatOrders } from './reservations'
import { refreshSampleDates } from './sample-dates'

const OPEN = ['pending', 'confirmed', 'processing'] as const
/** Orders visitors placed themselves (checkout or the assistant chat). */
const VISITOR_SOURCES = ['storefront', 'assistant']

export interface MaintenanceReport {
  chatHoldsReleased: number
  cancelled: number
  unitsReturned: number
  restockedVariants: number
  anonymisedOrders: number
  deletedCarts: number
  deletedChats: number
  deletedMetaReceipts: number
}

/** Seeded stock per SKU — the demo's intended shelf. */
function seededBaseline(): Map<string, number> {
  const map = new Map<string, number>()
  for (const p of PRODUCTS) {
    for (const color of p.colors) {
      p.sizes.forEach((size, i) => {
        const colorPart = color.code
          .split('-')
          .map((s) => s.slice(0, 3))
          .join('')
          .toUpperCase()
          .slice(0, 6)
        map.set(`MN-${p.code}-${colorPart}-${size === 'ONE SIZE' ? 'OS' : size.replace(/\s+/g, '')}`, p.stock[color.code][i])
      })
    }
  }
  return map
}

export async function runDemoMaintenance(ctx: ServiceContext): Promise<MaintenanceReport> {
  if (ctx.actor) throw new ServiceError('forbidden', 'Maintenance runs as the system only.')
  const report: MaintenanceReport = { chatHoldsReleased: 0, cancelled: 0, unitsReturned: 0, restockedVariants: 0, anonymisedOrders: 0, deletedCarts: 0, deletedChats: 0, deletedMetaReceipts: 0 }
  const stale = new Date(ctx.now.getTime() - STOREFRONT_OPEN_HOURS * 3_600_000)

  await refreshSampleDates(ctx.db, ctx.now)

  // 0. Chat orders past their payment window.
  const holds = await releaseExpiredChatOrders(ctx.db, { now: ctx.now, limit: 200 })
  report.chatHoldsReleased = holds.cancelled
  report.unitsReturned += holds.unitsReturned

  // 1. Abandoned visitor orders.
  const abandoned = await ctx.db
    .select({ id: t.orders.id })
    .from(t.orders)
    .where(and(inArray(t.orders.source, VISITOR_SOURCES), inArray(t.orders.status, [...OPEN]), lt(t.orders.placedAt, stale)))
    .limit(200)
  for (const { id } of abandoned) {
    await ctx.db.transaction(async (tx) => {
      const [order] = await tx.select().from(t.orders).where(eq(t.orders.id, id)).for('update')
      if (!order || !(OPEN as readonly string[]).includes(order.status)) return
      const items = await tx.select().from(t.orderItems).where(eq(t.orderItems.orderId, id))
      for (const item of items) {
        if (!item.variantId) continue
        await applyStockChange(tx, { variantId: item.variantId, delta: item.quantity, reason: 'order_cancelled', orderId: id, actorLabel: 'Систем', note: `Демо захиалга ${STOREFRONT_OPEN_HOURS} цагийн дараа автоматаар цуцлагдсан` })
        report.unitsReturned += item.quantity
      }
      await tx.update(t.orders).set({ status: 'cancelled', cancelledAt: ctx.now, cancelReason: `Демо захиалга ${STOREFRONT_OPEN_HOURS} цагийн дараа автоматаар цуцлагдсан.` }).where(eq(t.orders.id, id))
      await tx.insert(t.orderEvents).values({ orderId: id, fromStatus: order.status, toStatus: 'cancelled', note: `Демо захиалга ${STOREFRONT_OPEN_HOURS} цагийн дараа автоматаар цуцлагдсан. Бараа агуулахад буцсан.`, actorLabel: 'Систем' })
      report.cancelled++
    })
  }

  // 2. Restore the demo shelf where completed visitor orders drew it down. Units still
  //    reserved by open orders count as on the shelf, so nothing is ever double-counted.
  const baseline = seededBaseline()
  const variants = await ctx.db.select({ id: t.productVariants.id, sku: t.productVariants.sku, stock: t.productVariants.stock }).from(t.productVariants).where(eq(t.productVariants.isActive, true))
  const reservedRows = await ctx.db
    .select({ variantId: t.orderItems.variantId, units: sql<number>`sum(${t.orderItems.quantity})::int` })
    .from(t.orderItems)
    .innerJoin(t.orders, eq(t.orders.id, t.orderItems.orderId))
    .where(inArray(t.orders.status, [...OPEN]))
    .groupBy(t.orderItems.variantId)
  const reserved = new Map(reservedRows.map((r) => [r.variantId, r.units]))
  for (const v of variants) {
    const target = baseline.get(v.sku)
    const effective = v.stock + (reserved.get(v.id) ?? 0)
    if (target === undefined || effective >= target) continue
    await ctx.db.transaction((tx) =>
      applyStockChange(tx, { variantId: v.id, delta: target - effective, reason: 'restock', actorLabel: 'Систем', note: 'Демо: өдөр тутмын нөхөн дүүргэлт' }),
    )
    report.restockedVariants++
  }

  // 3. Personal details typed by visitors are kept 30 days.
  const retention = new Date(ctx.now.getTime() - 30 * 86_400_000)
  const anonymised = await ctx.db
    .update(t.orders)
    .set({ customerName: 'Демо зочин', customerPhone: '00000000', customerEmail: null, address: 'Устгасан (30 хоног)', deliveryNote: null })
    .where(and(inArray(t.orders.source, VISITOR_SOURCES), lt(t.orders.placedAt, retention), sql`${t.orders.customerName} <> 'Демо зочин'`))
    .returning({ id: t.orders.id })
  report.anonymisedOrders = anonymised.length
  await ctx.db
    .update(t.customers)
    .set({ name: 'Демо зочин', phone: sql`'0000' || substr(md5(${t.customers.id}::text), 1, 4)`, email: null })
    .where(and(isNotNull(t.customers.visitorId), lt(t.customers.createdAt, retention), sql`${t.customers.name} <> 'Демо зочин'`))

  // Chats visitors had with the assistant (messages and hand-overs go with them).
  const chats = await ctx.db
    .delete(t.chatConversations)
    .where(and(inArray(t.chatConversations.channel, ['website', 'messenger', 'instagram']), lt(t.chatConversations.lastMessageAt, retention)))
    .returning({ id: t.chatConversations.id })
  report.deletedChats = chats.length
  report.deletedMetaReceipts = await purgeReceipts(ctx.db, 30, ctx.now)

  // 4. Housekeeping.
  await ctx.db.delete(t.chatConversations).where(and(eq(t.chatConversations.channel, 'test'), lt(t.chatConversations.lastMessageAt, new Date(ctx.now.getTime() - 7 * 86_400_000))))
  await ctx.db.delete(t.chatErrors).where(lt(t.chatErrors.createdAt, new Date(ctx.now.getTime() - 90 * 86_400_000)))
  const carts = await ctx.db.delete(t.carts).where(lt(t.carts.expiresAt, ctx.now)).returning({ id: t.carts.id })
  report.deletedCarts = carts.length
  await pruneRateLimits(ctx.db)
  await ctx.db.delete(t.demoPrices).where(lt(t.demoPrices.updatedAt, new Date(ctx.now.getTime() - 7 * 86_400_000)))
  await ctx.db.delete(t.sessions).where(lt(t.sessions.expiresAt, ctx.now))
  return report
}
