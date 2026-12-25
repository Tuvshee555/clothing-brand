import { and, asc, desc, eq } from 'drizzle-orm'
import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { Suspense } from 'react'
import { OrderProgress } from '@/components/order-progress'
import { DemoAdminButton } from '@/components/store/demo-admin-link'
import { DoorPayment } from '@/components/store/door-payment'
import { PaymentPanel } from '@/components/store/payment-panel'
import { ShopHelp } from '@/components/store/shop-contact'
import { TrackOrderForm } from '@/components/store/track-order-form'
import { buttonClass } from '@/components/ui/button'
import { Badge } from '@/components/ui/feedback'
import { sizeLabel } from '@/lib/catalog'
import { formatMoney } from '@/lib/money'
import {
  ORDER_STATUS_LABELS,
  orderNextStep,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  STOREFRONT_OPEN_HOURS,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from '@/lib/orders'
import { formatPhone } from '@/lib/phone'
import { addressLine } from '@/lib/regions'
import { SAMPLE_PAYMENT_LINE, SAMPLE_SHOP_LINE } from '@/lib/test-shop'
import { db } from '@/server/db'
import * as t from '@/server/db/schema'
import { DOOR_PROVIDER } from '@/server/payments/ursgal'
import { findCustomerOrder, normalizeOrderNumber } from '@/server/services/orders'
import { readVisitorKey } from '@/server/visitor'

export const metadata: Metadata = { title: 'Захиалга', robots: { index: false, follow: false } }

type Props = { params: Promise<{ number: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

const fmt = new Intl.DateTimeFormat('mn-MN', { timeZone: 'Asia/Ulaanbaatar', dateStyle: 'medium', timeStyle: 'short' })

/** The one moment worth a little motion: the ring closes and the tick draws itself. */
function PaidMark() {
  return (
    <svg viewBox="0 0 96 96" className="paid-mark mx-auto h-24 w-24 text-success" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="48" cy="48" r="44" pathLength="1" />
      <path d="M30 50 L43 63 L67 36" pathLength="1" />
    </svg>
  )
}

/** The order exists for someone else's browser: ask for its phone instead of saying "not found". */
function OrderLocked({ number }: { number: string }) {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="max-w-md">
        <p className="eyebrow text-stone-600">Захиалга {number}</p>
        <h1 className="display mt-2 text-[38px] sm:text-[48px]">Захиалгаа харах</h1>
        <p className="mt-3 text-[16.5px] leading-relaxed text-stone-600">
          Энэ захиалгыг харахын тулд захиалга өгсөн утасны дугаараа оруулна уу. Дараа нь захиалгын явцаа харж, төлбөрөө хийнэ.
        </p>
        <div className="mt-8">
          <TrackOrderForm defaultNumber={number} />
        </div>
      </div>
      <ShopHelp className="h-fit" />
    </div>
  )
}

async function OrderBody({ params, searchParams }: Props) {
  // connection(): the lookup link's expiry is checked against the clock, read only at request time.
  const [{ number }, sp, visitorKey] = await Promise.all([params, searchParams, readVisitorKey(), connection()])
  const token = typeof sp.t === 'string' ? sp.t : null
  const order = await findCustomerOrder(db, number, { token, visitorKey })
  if (!order) {
    if (normalizeOrderNumber(number) !== number) notFound()
    return <OrderLocked number={number} />
  }
  const [items, events, payment] = await Promise.all([
    db.select().from(t.orderItems).where(eq(t.orderItems.orderId, order.id)),
    db.select().from(t.orderEvents).where(eq(t.orderEvents.orderId, order.id)).orderBy(asc(t.orderEvents.createdAt)),
    db
      .select()
      .from(t.payments)
      .where(and(eq(t.payments.orderId, order.id)))
      .orderBy(desc(t.payments.createdAt))
      .limit(1)
      .then((r) => r[0] ?? null),
  ])
  const status = order.status as OrderStatus
  const paymentStatus = order.paymentStatus as PaymentStatus
  const paymentMethod = order.paymentMethod as PaymentMethod
  const awaitingQpay = paymentMethod === 'qpay' && paymentStatus === 'unpaid' && status !== 'cancelled'
  const paymentMode = (payment?.mode as 'mock' | 'sandbox' | 'production' | undefined) ?? 'mock'
  // Chat orders carry their own hold; a website order stays open for STOREFRONT_OPEN_HOURS.
  const deadline = awaitingQpay ? (order.expiresAt ?? new Date(order.placedAt.getTime() + STOREFRONT_OPEN_HOURS * 3_600_000)) : null

  // Straight after paying (or ordering with cash on delivery): one clear screen, two ways on.
  if (sp.done === '1' && !awaitingQpay && status !== 'cancelled') {
    const paid = paymentStatus === 'simulated' || paymentStatus === 'paid'
    // Beside a real invoice the visitor chose «Мөнгө төлөхгүйгээр үзэх».
    const skipped = events.some((e) => e.note?.startsWith('Туршилтаар үргэлжлүүлсэн'))
    const back = new URLSearchParams(token ? { t: token } : {}).toString()
    return (
      <div className="mx-auto max-w-xl text-center">
        <PaidMark />
        <h1 className="display mt-6 text-[42px] sm:text-[56px]">{paid ? 'Төлбөр орлоо' : 'Захиалга орлоо'}</h1>
        <p className="mt-4 text-[18px]">
          Захиалгын дугаар: <strong className="tabular whitespace-nowrap font-medium">{order.number}</strong>
        </p>
        <p className="mt-1 text-[18px]">
          Нийт: <strong className="tabular font-medium">{formatMoney(order.total)}</strong>
        </p>
        <div className="mt-6 flex justify-center gap-2" aria-hidden>
          {items.slice(0, 4).map((item) => (
            <span key={item.id} className="relative aspect-[4/5] w-16 bg-bone">
              {item.imageUrl && <Image src={item.imageUrl} alt="" fill sizes="64px" className="object-cover" />}
            </span>
          ))}
        </div>
        <div className="mt-8 grid gap-3">
          <Link href={`/orders/${order.number}${back ? `?${back}` : ''}`} className={buttonClass('primary', 'lg', 'w-full')}>
            Захиалгаа харах
          </Link>
          <DemoAdminButton next={`/admin/orders/${order.id}`} className="w-full" />
        </div>
        <p className="mt-6 text-[16px] leading-relaxed text-stone-600">
          {paymentStatus === 'simulated' && (skipped ? 'Туршилтаар үргэлжлүүлсэн, мөнгө төлөөгүй. ' : `${SAMPLE_PAYMENT_LINE}. `)}
          {SAMPLE_SHOP_LINE}
        </p>
      </div>
    )
  }

  // One grid whose source order is the phone order (title → payment → steps → items →
  // delivery → help); from `lg` the payment card sits in the right column, sticky.
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-flow-dense lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-x-10 lg:gap-y-10">
      <div className="lg:col-start-1">
        {awaitingQpay && <p className="text-[16px] text-stone-600">Захиалга {order.number}</p>}
        <h1 className="display mt-1 text-[38px] sm:text-[48px]">{awaitingQpay ? (
            'Банкаа сонгоно уу'
          ) : (
            <>
              Захиалга <span className="whitespace-nowrap">{order.number}</span>
            </>
          )}</h1>
        <p className="mt-3 max-w-xl text-[17px] leading-relaxed text-charcoal">{orderNextStep({ status, paymentMethod, paymentStatus })}</p>
        {!awaitingQpay && status !== 'cancelled' && (
          <div className="mt-6">
            <OrderProgress status={status} />
          </div>
        )}
        {order.source === 'assistant' && <p className="mt-2 text-[15.5px] text-stone-600">Энэ захиалгыг дэлгүүрийн туслахаар чатаар үүсгэсэн.</p>}
      </div>

      <section aria-labelledby="payment-title" className="h-fit border border-stone-200 bg-white p-5 sm:p-6 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-4 lg:row-start-1 lg:self-start">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 id="payment-title" className="text-[17px] font-medium">
            {awaitingQpay ? 'Төлөх дүн' : PAYMENT_METHOD_LABELS[paymentMethod]}
          </h2>
          <span className="tabular text-[24px] font-medium">{formatMoney(order.total)}</span>
        </div>
        {!awaitingQpay && <Badge tone={paymentStatus === 'unpaid' ? 'warning' : 'success'} className="mb-3">{PAYMENT_STATUS_LABELS[paymentStatus]}</Badge>}
        {awaitingQpay ? (
          <>
          {payment?.provider === DOOR_PROVIDER && payment.status === 'pending' ? (
            <DoorPayment number={order.number} token={token} total={order.total} qrImage={payment.qrImage} links={payment.links ?? []} />
          ) : (
            <PaymentPanel number={order.number} token={token} total={order.total} mode={paymentMode} hasInvoice={payment?.status === 'pending'} qrImage={payment?.qrImage ?? null} />
          )}
          {deadline && (
            <p className="mt-5 text-[15px] text-stone-600">
              <span className="tabular">{fmt.format(deadline)}</span> хүртэл төлөөгүй бол захиалга цуцлагдана.
            </p>
          )}
          </>
        ) : paymentMethod === 'cash_on_delivery' ? (
          <p className="text-[15.5px] text-stone-600">Барааг хүлээн авахдаа бэлнээр эсвэл картаар төлнө.</p>
        ) : paymentStatus === 'simulated' ? (
          <p className="text-[15.5px] text-stone-600">Жишээ төлбөр, мөнгө шилжээгүй.</p>
        ) : null}
      </section>

      {(awaitingQpay || status === 'cancelled') && (
        <div className="lg:col-start-1">
          <h2 className="eyebrow mb-4">Захиалгын явц</h2>
          <OrderProgress status={status} />
        </div>
      )}

      <section className="lg:col-start-1">
        <h2 className="eyebrow mb-4">Бараа</h2>
        <ul className="divide-y divide-stone-200 border-y border-stone-200">
          {items.map((item) => (
            <li key={item.id} className="flex gap-4 py-4">
              <span className="relative aspect-[4/5] w-16 shrink-0 bg-bone">
                {item.imageUrl && <Image src={item.imageUrl} alt={item.productName} fill sizes="64px" className="object-cover" />}
              </span>
              <div className="flex-1 text-[16px]">
                <Link href={`/products/${item.productSlug}`} className="hover:underline">
                  {item.productName}
                </Link>
                <p className="text-[15.5px] text-stone-600">
                  {item.colorName} · {sizeLabel(item.size)} · {item.quantity} × {formatMoney(item.unitPrice)}
                </p>
              </div>
              <span className="tabular text-[16px]">{formatMoney(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <dl className="ml-auto mt-4 max-w-xs space-y-1.5 text-[16px]">
          <div className="flex justify-between">
            <dt>Барааны дүн</dt>
            <dd className="tabular">{formatMoney(order.subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Хүргэлт</dt>
            <dd className="tabular">{order.shippingFee === 0 ? 'Үнэгүй' : formatMoney(order.shippingFee)}</dd>
          </div>
          <div className="flex justify-between border-t border-stone-200 pt-2 font-medium">
            <dt>Нийт</dt>
            <dd className="tabular">{formatMoney(order.total)}</dd>
          </div>
        </dl>
      </section>

      <section className="grid gap-6 sm:grid-cols-2 lg:col-start-1">
        <div>
          <h2 className="eyebrow mb-3">Хүргэлт</h2>
          <p className="text-[16px] leading-relaxed">
            {order.customerName}
            <br />
            {formatPhone(order.customerPhone)}
            <br />
            {addressLine(order)}
            {order.deliveryNote && (
              <>
                <br />
                <span className="text-stone-600">{order.deliveryNote}</span>
              </>
            )}
          </p>
          <p className="mt-2 text-[15.5px] text-stone-600">{order.shippingMethodName.replace(' — ', ', ')}</p>
        </div>
        <div>
          <h2 className="eyebrow mb-3">Түүх</h2>
          <ol className="space-y-2 text-[15.5px]">
            {events.map((e) => (
              <li key={e.id}>
                <span className="text-stone-600">{fmt.format(e.createdAt)}</span> · {ORDER_STATUS_LABELS[e.toStatus as OrderStatus]}
                {e.note && <span className="block text-stone-600">{e.note}</span>}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <div className="space-y-6 lg:col-start-2">
        <ShopHelp title="Захиалгын талаар асуух уу?" />
        <div className="border border-stone-200 bg-paper-2 p-6">
          <p className="text-[17px] font-medium">Дэлгүүрийн эзэн юу хардаг вэ?</p>
          <p className="mt-2 text-[16px] leading-relaxed text-stone-600">Энэ захиалга админд орсон байгаа. Төлөвийг нь сольж үзээрэй, энэ хуудсанд шууд харагдана.</p>
          <DemoAdminButton next={`/admin/orders/${order.id}`} className="mt-4 w-full" />
        </div>
        <p className="text-[14.5px] leading-relaxed text-stone-500">
          Энэ хуудасны холбоосыг хадгалаарай. Өөр утас, компьютерээс{' '}
          <Link href="/track" className="underline underline-offset-2">
            Захиалга хянах
          </Link>{' '}
          хэсэгт захиалгын дугаар, утасны дугаараа оруулж харна.
        </p>
      </div>
    </div>
  )
}

export default function OrderPage(props: Props) {
  return (
    <div className="container-page pt-10 sm:pt-14">
      <Suspense fallback={<div className="h-96 animate-pulse bg-paper-2" />}>
        <OrderBody {...props} />
      </Suspense>
    </div>
  )
}
