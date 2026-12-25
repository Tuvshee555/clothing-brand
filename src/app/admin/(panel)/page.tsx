import { ArrowRight } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { DailyBars } from '@/components/admin/bar-chart'
import { Card, dateTime, OrderStatusBadge, PageHeader, PaymentBadge, Stat } from '@/components/admin/ui'
import { sizeLabel } from '@/lib/catalog'
import { INVENTORY_REASON_LABELS, type InventoryReason } from '@/lib/inventory'
import { formatMoney } from '@/lib/money'
import { ORDER_STATUS_LABELS, type OrderStatus, type PaymentStatus } from '@/lib/orders'
import { requireAdminPage } from '@/server/auth/current'
import { getDashboard } from '@/server/queries/admin'

export const metadata: Metadata = { title: 'Хянах самбар' }

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [actor, sp] = await Promise.all([requireAdminPage('/admin', 'dashboard.view'), searchParams])
  const d = await getDashboard(actor)
  const activity = [
    ...d.events.map((e) => ({
      key: `e-${e.id}`,
      at: e.createdAt,
      text: (
        <>
          <Link href={`/admin/orders/${e.orderId}`} className="font-medium hover:underline">
            {e.number}
          </Link>{' '}
          → {ORDER_STATUS_LABELS[e.toStatus as OrderStatus]} <span className="text-stone-500">· {e.actorLabel}</span>
        </>
      ),
    })),
    ...d.stockMoves.map((m) => ({
      key: `s-${m.id}`,
      at: m.createdAt,
      text: (
        <>
          {m.productName} ({m.colorName}, {sizeLabel(m.size)}){' '}
          <span className={m.delta > 0 ? 'text-success' : 'text-danger'}>{m.delta > 0 ? `+${m.delta}` : m.delta}</span>{' '}
          <span className="text-stone-500">· {INVENTORY_REASON_LABELS[m.reason as InventoryReason]}</span>
        </>
      ),
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 6)

  const own = actor.role === 'demo' ? d.recentOrders.find((o) => o.source !== 'seed') : undefined

  const today = d.daily.find((x) => x.day === d.today) ?? { orders: 0, revenue: 0 }
  const twoWeeks = d.daily.reduce((s, x) => s + x.revenue, 0)

  return (
    <>
      <PageHeader title={actor.role === 'demo' ? 'Өнөөдөр' : `Сайн байна уу, ${actor.name}`} description={actor.role === 'demo' ? 'Тоо, захиалга нь жишээ. Таны хийсэн захиалга ч энд орж ирнэ.' : 'Дэлгүүрийн өнөөдрийн байдал.'} />
      {sp.denied && <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-[15px] text-warning">Танд тэр хуудсыг үзэх эрх байхгүй байна.</p>}

      {own && (
        <Link href={`/admin/orders/${own.id}`} className="mb-4 flex flex-col gap-x-4 gap-y-2 rounded-xl border-2 border-ink bg-white p-5 hover:bg-paper sm:flex-row sm:items-center">
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-medium">Таны захиалга {own.number}</span>
            <span className="mt-0.5 block text-[15px] text-stone-600">
              {own.customerName} · {formatMoney(own.total)}
            </span>
          </span>
          <span>
            <OrderStatusBadge status={own.status as OrderStatus} />
          </span>
          <span className="inline-flex min-h-11 items-center gap-1.5 text-[16px] font-medium">
            Нээх <ArrowRight className="h-4 w-4" aria-hidden />
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Өнөөдрийн захиалга" value={today.orders} />
        <Stat label="Өнөөдрийн борлуулалт" value={formatMoney(today.revenue)} />
        <Stat label="Хариу хүлээж байгаа" value={d.totals.pending} tone={d.totals.pending > 0 ? 'warning' : undefined} />
        <Stat label="14 хоногийн борлуулалт" value={formatMoney(twoWeeks)} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="Шинэ захиалга" actions={<Link href="/admin/orders" className="inline-flex min-h-11 items-center text-[15px] underline underline-offset-4">Бүгдийг харах</Link>} padded={false}>
          <ul className="divide-y divide-stone-100">
            {d.recentOrders.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/orders/${o.id}`} className="block px-5 py-3.5 hover:bg-paper">
                  <span className="flex items-baseline justify-between gap-3 text-[16px]">
                    <span className="min-w-0 truncate font-medium">{o.customerName}</span>
                    <span className="tabular shrink-0 font-medium">{formatMoney(o.total)}</span>
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[14.5px] text-stone-600">
                    {dateTime.format(o.placedAt)}
                    <OrderStatusBadge status={o.status as OrderStatus} />
                    <PaymentBadge status={o.paymentStatus as PaymentStatus} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Дуусаж байгаа бараа" actions={<Link href="/admin/inventory?filter=low" className="inline-flex min-h-11 items-center text-[15px] underline underline-offset-4">Үлдэгдэл</Link>}>
          {d.lowStock.length === 0 ? (
            <p className="text-[15px] text-stone-600">Бүх бараа хангалттай байна.</p>
          ) : (
            <ul className="space-y-3 text-[15.5px]">
              {d.lowStock.slice(0, 6).map((v) => (
                <li key={v.variantId} className="flex items-center gap-3">
                  <Link href={`/admin/products/${v.productId}`} className="min-w-0 flex-1 hover:underline">
                    {v.productName}
                    <span className="block text-[14.5px] text-stone-600">
                      {v.colorName}, {sizeLabel(v.size)}
                    </span>
                  </Link>
                  <span className={`tabular shrink-0 rounded-full px-2.5 py-0.5 text-[14px] font-medium ${v.stock === 0 ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}>
                    {v.stock === 0 ? 'Дууссан' : `${v.stock} үлдсэн`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="Сүүлийн 14 хоногийн борлуулалт">
          <DailyBars days={14} data={d.daily} today={d.today} />
        </Card>
        <Card title="Их зарагдсан бараа">
          {d.topProducts.length === 0 ? (
            <p className="text-[15px] text-stone-600">Захиалга алга.</p>
          ) : (
            <ol className="space-y-3">
              {d.topProducts.map((p) => (
                <li key={p.slug} className="flex items-baseline gap-3 text-[15.5px]">
                  <span className="min-w-0 flex-1">{p.name}</span>
                  <span className="tabular text-stone-600">{p.units} ш</span>
                  <span className="tabular shrink-0 text-right">{formatMoney(p.revenue)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Card title="Сүүлийн өөрчлөлт">
          <ul className="space-y-2.5 text-[14.5px]">
            {activity.map((a) => (
              <li key={a.key} className="flex gap-3">
                <span className="w-24 shrink-0 text-stone-600">{dateTime.format(a.at)}</span>
                <span className="min-w-0">{a.text}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  )
}
