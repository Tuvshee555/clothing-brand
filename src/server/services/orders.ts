// Order lifecycle after checkout: status changes (with stock restored on
// cancellation), QPay invoices and the demo payment simulation, and cash
// payments recorded by staff.
import { and, desc, eq } from 'drizzle-orm'
import { canTransition, ORDER_STATUS_LABELS, restoresStock, type OrderStatus } from '@/lib/orders'
import { markPaidInput, orderStatusInput } from '@/lib/validation/admin'
import { actorLabel, audit } from '@/server/audit'
import { ERR, ServiceError, type Actor, type ServiceContext } from '@/server/context'
import type { Database } from '@/server/db/client'
import * as t from '@/server/db/schema'
import { getQPay } from '@/server/payments'
import { doorInvoice, DOOR_PROVIDER, getDoor } from '@/server/payments/ursgal'
import { normalizePhone } from '@/lib/phone'
import { TEST_PHONE } from '@/lib/test-shop'
import { hmac, sha256Hex, safeEqual } from '@/server/security/crypto'
import { applyStockChange } from './inventory'

type Order = typeof t.orders.$inferSelect

/** Demo visitors may only act on orders their own browser placed — at checkout or in the chat — never on sample orders. */
export function demoCanTouch(actor: Actor, order: Pick<Order, 'visitorId' | 'source'>): boolean {
  return actor.role !== 'demo' || ((order.source === 'storefront' || order.source === 'assistant') && !!actor.visitorKey && order.visitorId === actor.visitorKey)
}

export async function transitionOrder(ctx: ServiceContext & { actor: Actor }, raw: unknown) {
  const input = orderStatusInput.parse(raw)
  return ctx.db.transaction(async (tx) => {
    const [order] = await tx.select().from(t.orders).where(eq(t.orders.id, input.orderId)).for('update')
    if (!order) throw ERR.notFound('Захиалга')
    if (!demoCanTouch(ctx.actor, order)) {
      throw new ServiceError(
        'demo_scope',
        'Демо горимд зөвхөн та өөрөө дэлгүүрээс үүсгэсэн захиалгын төлөвийг өөрчилнө. Жишээ захиалгууд зөвхөн харагдана.',
      )
    }
    const from = order.status as OrderStatus
    const to = input.to
    if (!canTransition(from, to)) {
      throw new ServiceError('invalid_transition', `«${ORDER_STATUS_LABELS[from]}» төлөвөөс «${ORDER_STATUS_LABELS[to]}» руу шилжих боломжгүй.`)
    }
    if (to === 'cancelled' && !input.note) {
      throw new ServiceError('reason_required', 'Цуцлах шалтгаанаа бичнэ үү.', { note: 'Цуцлах шалтгаанаа бичнэ үү.' })
    }

    const label = actorLabel(ctx.actor)
    let restored = 0
    if (restoresStock(from, to)) {
      const items = await tx
        .select({ variantId: t.orderItems.variantId, quantity: t.orderItems.quantity })
        .from(t.orderItems)
        .where(eq(t.orderItems.orderId, order.id))
      for (const item of items) {
        if (!item.variantId) continue
        await applyStockChange(tx, {
          variantId: item.variantId,
          delta: item.quantity,
          reason: 'order_cancelled',
          orderId: order.id,
          actorUserId: ctx.actor.userId,
          actorLabel: label,
          note: `${order.number} цуцлагдсан`,
        })
        restored += item.quantity
      }
    }

    const now = ctx.now
    await tx
      .update(t.orders)
      .set({
        status: to,
        ...(to === 'confirmed' ? { confirmedAt: now } : {}),
        ...(to === 'shipped' ? { shippedAt: now } : {}),
        ...(to === 'delivered' ? { deliveredAt: now } : {}),
        ...(to === 'cancelled' ? { cancelledAt: now, cancelReason: input.note } : {}),
      })
      .where(eq(t.orders.id, order.id))
    await tx.insert(t.orderEvents).values({
      orderId: order.id,
      fromStatus: from,
      toStatus: to,
      note: input.note ?? (restored > 0 ? `${restored} ширхэг бараа агуулахад буцлаа.` : null),
      actorUserId: ctx.actor.userId,
      actorLabel: label,
    })
    if (to === 'cancelled' && order.paymentMethod === 'qpay' && order.paymentStatus === 'unpaid') {
      await tx.update(t.payments).set({ status: 'cancelled' }).where(and(eq(t.payments.orderId, order.id), eq(t.payments.status, 'pending')))
    }
    await audit(tx, ctx.actor, 'order.status_changed', { type: 'order', id: order.id }, { number: order.number, from, to, restored })
    return { number: order.number, from, to, restored }
  })
}

/** Staff record that cash/card was received on delivery. Not available to the public demo. */
export async function recordCashPayment(ctx: ServiceContext & { actor: Actor }, raw: unknown) {
  const { orderId } = markPaidInput.parse(raw)
  if (ctx.actor.role === 'demo') throw ERR.demoReadOnly()
  return ctx.db.transaction(async (tx) => {
    const [order] = await tx.select().from(t.orders).where(eq(t.orders.id, orderId)).for('update')
    if (!order) throw ERR.notFound('Захиалга')
    if (order.paymentMethod !== 'cash_on_delivery') throw new ServiceError('wrong_method', 'Энэ захиалга хүргэлтээр төлөх захиалга биш.')
    if (order.status === 'cancelled') throw new ServiceError('cancelled', 'Цуцлагдсан захиалгад төлбөр бүртгэхгүй.')
    if (order.paymentStatus !== 'unpaid') throw new ServiceError('already_paid', 'Төлбөр аль хэдийн бүртгэгдсэн байна.')
    await tx.update(t.orders).set({ paymentStatus: 'paid' }).where(eq(t.orders.id, order.id))
    await tx.insert(t.orderEvents).values({
      orderId: order.id,
      fromStatus: order.status,
      toStatus: order.status,
      note: 'Хүргэлтийн үед төлбөр хүлээн авсныг бүртгэв.',
      actorUserId: ctx.actor.userId,
      actorLabel: actorLabel(ctx.actor),
    })
    await audit(tx, ctx.actor, 'order.payment_recorded', { type: 'order', id: order.id }, { number: order.number, amount: order.total })
    return { number: order.number }
  })
}

// ---------------------------------------------------------------------------
// Customer side: order page access and QPay
// ---------------------------------------------------------------------------

const ORDER_NUMBER = /^MN-\d{5,9}$/
/** How long a link from «Захиалга хянах» (order number + phone) keeps opening the order. */
const LOOKUP_GRANT_DAYS = 7

/**
 * A link token for an order found by number + phone on another device. Only the order's
 * secret link is stored (as a hash), so this signs the order number and an expiry with
 * the server secret, bound to that hash: it cannot be forged and needs no new storage.
 * Format `g.<expiry, base36 seconds>.<signature>`; accepted wherever `?t=` is.
 */
export function orderLookupGrant(order: { number: string; accessTokenHash: string }, now: Date): string {
  const exp = Math.floor(now.getTime() / 1000 + LOOKUP_GRANT_DAYS * 86_400).toString(36)
  return `g.${exp}.${hmac(`order-lookup:${order.number}:${exp}:${order.accessTokenHash}`)}`
}

function grantOk(token: string, order: { number: string; accessTokenHash: string }, now: Date): boolean {
  const [, exp, signature] = token.split('.')
  if (!exp || !signature || !/^[0-9a-z]{1,10}$/.test(exp) || parseInt(exp, 36) * 1000 < now.getTime()) return false
  return safeEqual(hmac(`order-lookup:${order.number}:${exp}:${order.accessTokenHash}`), signature)
}

/** «MN-10001», «mn 10001» or «10001» → «MN-10001»; null when it cannot be an order number. */
export function normalizeOrderNumber(input: string): string | null {
  const digits = input.trim().toUpperCase().replace(/^MN[\s-]*/, '').replace(/\s+/g, '')
  const number = `MN-${digits}`
  return ORDER_NUMBER.test(number) ? number : null
}

/** The order if this browser placed it, or the visitor holds its secret link or a lookup link. */
export async function findCustomerOrder(db: Database, number: string, access: { token?: string | null; visitorKey?: string | null }, now = new Date()) {
  if (!ORDER_NUMBER.test(number)) return null
  const [order] = await db.select().from(t.orders).where(eq(t.orders.number, number)).limit(1)
  if (!order) return null
  const token = access.token && access.token.length < 100 ? access.token : null
  const tokenOk = !!token && (token.startsWith('g.') ? grantOk(token, order, now) : safeEqual(sha256Hex(token), order.accessTokenHash))
  const visitorOk = !!access.visitorKey && order.visitorId === access.visitorKey
  return tokenOk || visitorOk ? order : null
}

/**
 * «Захиалга хянах»: the order number and the phone it was placed with open the order on any
 * device. Returns the order number and a lookup link token, or null — the same null whether
 * the number does not exist or the phone does not match, so neither can be probed.
 * The test person's phone is the same for every visitor, so with it only the browser that
 * placed the order finds it.
 */
export async function lookupOrder(db: Database, numberInput: string, phoneInput: string, now: Date, visitorKey: string | null = null): Promise<{ number: string; token: string } | null> {
  const number = normalizeOrderNumber(numberInput)
  const phone = normalizePhone(phoneInput)
  if (!number || !phone) return null
  const [order] = await db.select().from(t.orders).where(eq(t.orders.number, number)).limit(1)
  if (!order || !safeEqual(order.customerPhone, phone)) return null
  if (phone === TEST_PHONE && (!visitorKey || order.visitorId !== visitorKey)) return null
  return { number, token: orderLookupGrant(order, now) }
}

/** Creates (or returns) the QPay invoice for an unpaid QPay order. Never inside a DB transaction. */
export async function ensureQpayInvoice(db: Database, order: Order, callbackBase: string) {
  if (order.paymentMethod !== 'qpay' || order.paymentStatus !== 'unpaid' || order.status === 'cancelled') return null
  const [pending] = await db
    .select()
    .from(t.payments)
    .where(and(eq(t.payments.orderId, order.id), eq(t.payments.status, 'pending')))
    .orderBy(desc(t.payments.createdAt))
    .limit(1)
  if (pending) return pending
  const qpay = getQPay()
  // The sample shop first asks Ursgal Digital's door for a real invoice; without one it simulates.
  const real = qpay.mode === 'mock' ? await doorInvoice(order.total) : null
  if (real) {
    const [payment] = await db
      .insert(t.payments)
      .values({
        orderId: order.id,
        provider: DOOR_PROVIDER,
        mode: 'production',
        status: 'pending',
        amount: order.total,
        providerInvoiceId: real.providerInvoiceId,
        qrText: real.qrText,
        qrImage: real.qrImage,
        links: real.deeplinks,
        isSimulated: false,
      })
      .returning()
    return payment
  }
  const invoice = await qpay.createInvoice({
    reference: order.number,
    amount: order.total,
    description: `${order.number} захиалгын төлбөр`,
    receiverCode: order.customerPhone,
    callbackUrl: `${callbackBase}/api/payments/qpay/callback?order=${encodeURIComponent(order.number)}`,
  })
  const [payment] = await db
    .insert(t.payments)
    .values({
      orderId: order.id,
      provider: 'qpay',
      mode: qpay.mode,
      status: 'pending',
      amount: order.total,
      providerInvoiceId: invoice.providerInvoiceId,
      qrText: invoice.qrText,
      qrImage: invoice.qrImage,
      links: invoice.deeplinks,
      isSimulated: qpay.mode === 'mock',
    })
    .returning()
  return payment
}

/**
 * The sample shop's "go on as paid": a press on a bank in the simulation, or «Мөнгө төлөхгүйгээр
 * үзэх» beside a real invoice from the door. The order is marked `simulated`, never `paid`, and
 * confirmed. A shop with its own QPay (sandbox, production) refuses it.
 */
export async function simulateQpayPayment(ctx: ServiceContext, number: string, access: { token?: string | null; visitorKey?: string | null }) {
  const order = await findCustomerOrder(ctx.db, number, access)
  if (!order) throw ERR.notFound('Захиалга')
  // Someone who has just paid for real and then presses «without paying» keeps the real payment.
  if ((await verifyQpayPayment(ctx, order.number)) === 'paid') return { number: order.number, already: true }
  return ctx.db.transaction(async (tx) => {
    const [locked] = await tx.select().from(t.orders).where(eq(t.orders.id, order.id)).for('update')
    if (locked.status === 'cancelled') throw new ServiceError('cancelled', 'Цуцлагдсан захиалгад төлбөр хийх боломжгүй.')
    if (locked.paymentMethod !== 'qpay') throw new ServiceError('wrong_method', 'Энэ захиалгыг хүргэлтээр төлөхөөр сонгосон байна.')
    if (locked.paymentStatus !== 'unpaid') return { number: locked.number, already: true }
    const [payment] = await tx
      .select()
      .from(t.payments)
      .where(and(eq(t.payments.orderId, locked.id), eq(t.payments.status, 'pending')))
      .orderBy(desc(t.payments.createdAt))
      .limit(1)
    if (!payment) throw new ServiceError('no_invoice', 'Төлбөрийн нэхэмжлэх үүсээгүй байна. Хуудсаа сэргээнэ үү.')
    const fromDoor = payment.provider === DOOR_PROVIDER
    if (!fromDoor && (!payment.isSimulated || payment.mode !== 'mock')) {
      throw new ServiceError('real_payment', 'Бодит QPay горимд төлбөрийг банкны аппликейшнээр хийнэ.')
    }
    if (fromDoor) {
      // The real invoice stays unpaid; the pretended payment is a row of its own.
      await tx.update(t.payments).set({ status: 'cancelled' }).where(eq(t.payments.id, payment.id))
      await tx.insert(t.payments).values({ orderId: locked.id, provider: 'qpay', mode: 'mock', status: 'paid', amount: locked.total, isSimulated: true, paidAt: ctx.now })
    } else {
      await tx.update(t.payments).set({ status: 'paid', paidAt: ctx.now }).where(eq(t.payments.id, payment.id))
    }
    const confirm = locked.status === 'pending'
    await tx
      .update(t.orders)
      .set({ paymentStatus: 'simulated', ...(confirm ? { status: 'confirmed' as const, confirmedAt: ctx.now } : {}) })
      .where(eq(t.orders.id, locked.id))
    await tx.insert(t.orderEvents).values({
      orderId: locked.id,
      fromStatus: locked.status,
      toStatus: confirm ? 'confirmed' : locked.status,
      note: fromDoor ? 'Туршилтаар үргэлжлүүлсэн, мөнгө төлөөгүй. Захиалга баталгаажлаа.' : 'QPay-ээр төлбөр орлоо (жишээ, мөнгө шилжээгүй). Захиалга баталгаажлаа.',
      actorLabel: 'QPay (жишээ)',
    })
    return { number: locked.number, already: false }
  })
}

/** Real QPay only: asks QPay whether the invoice is paid and records it. Never trusts the caller. */
export async function verifyQpayPayment(ctx: ServiceContext, number: string): Promise<'paid' | 'unpaid' | 'skipped'> {
  const [order] = await ctx.db.select().from(t.orders).where(eq(t.orders.number, number)).limit(1)
  if (!order || order.paymentStatus !== 'unpaid' || order.status === 'cancelled') return 'skipped'
  const [payment] = await ctx.db
    .select()
    .from(t.payments)
    .where(and(eq(t.payments.orderId, order.id), eq(t.payments.status, 'pending')))
    .orderBy(desc(t.payments.createdAt))
    .limit(1)
  if (!payment?.providerInvoiceId || payment.isSimulated) return 'skipped'
  const provider = payment.provider === DOOR_PROVIDER ? getDoor() : getQPay()
  if (!provider) return 'skipped'
  const check = await provider.checkInvoice(payment.providerInvoiceId, order.total)
  if (!check.paid || check.paidAmount < order.total) return 'unpaid'
  await ctx.db.transaction(async (tx) => {
    const [locked] = await tx.select().from(t.orders).where(eq(t.orders.id, order.id)).for('update')
    if (locked.paymentStatus !== 'unpaid') return
    await tx.update(t.payments).set({ status: 'paid', paidAt: ctx.now }).where(eq(t.payments.id, payment.id))
    const confirm = locked.status === 'pending'
    await tx
      .update(t.orders)
      .set({ paymentStatus: 'paid', ...(confirm ? { status: 'confirmed' as const, confirmedAt: ctx.now } : {}) })
      .where(eq(t.orders.id, locked.id))
    await tx.insert(t.orderEvents).values({
      orderId: locked.id,
      fromStatus: locked.status,
      toStatus: confirm ? 'confirmed' : locked.status,
      note: 'QPay төлбөр баталгаажлаа.',
      actorLabel: 'QPay',
    })
  })
  return 'paid'
}
