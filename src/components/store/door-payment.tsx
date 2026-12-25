'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Alert } from '@/components/ui/feedback'
import { formatMoney } from '@/lib/money'
import { checkPaymentAction, simulatePaymentAction } from '@/server/actions/store'

const POLL_MS = 4_000
const POLL_FOR_MS = 10 * 60_000

export type BankLink = { name: string; link: string; logo?: string | null }

/**
 * A real QPay invoice for a test order: bank apps on a phone, the QR on a big screen. The page asks
 * the server every 4 seconds whether the money arrived; it never decides that by itself. Whoever
 * does not want to pay goes on without paying.
 */
export function DoorPayment({ number, token, total, qrImage, links }: { number: string; token: string | null; total: number; qrImage: string | null; links: BankLink[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(true)
  const busy = useRef(false)
  const doneHref = `/orders/${number}?${new URLSearchParams({ ...(token ? { t: token } : {}), done: '1' })}`

  useEffect(() => {
    if (!waiting) return
    const until = Date.now() + POLL_FOR_MS
    const check = async () => {
      if (busy.current || document.visibilityState !== 'visible') return
      if (Date.now() > until) {
        setWaiting(false)
        return
      }
      busy.current = true
      try {
        const res = await checkPaymentAction(number, token)
        if (res.ok && res.data.status === 'paid') router.replace(doneHref)
      } catch {
        // Offline for a moment: the next tick asks again.
      } finally {
        busy.current = false
      }
    }
    const timer = setInterval(check, POLL_MS)
    // Coming back from the bank's app: ask at once.
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [waiting, number, token, router, doneHref])

  return (
    <div className="space-y-5">
      <p className="border border-warning/30 bg-warning-soft px-4 py-3 text-[16px] leading-relaxed text-charcoal">
        <strong className="font-medium">Жинхэнэ QPay төлбөр:</strong> таны данснаас {formatMoney(total)} гарна. Туршилт тул бараа ирэхгүй, мөнгийг буцаахгүй.
      </p>
      {links.length > 0 && (
        <ul className="grid grid-cols-2 gap-2.5 lg:hidden">
          {links.map((b) => (
            <li key={b.link}>
              <a href={b.link} className="flex min-h-16 items-center gap-3 border border-stone-300 bg-white px-3 py-2 text-[16px] font-medium leading-tight hover:border-ink">
                {/* eslint-disable-next-line @next/next/no-img-element -- bank logos come from QPay, already small. */}
                {b.logo && <img src={b.logo} alt="" width={40} height={40} loading="lazy" className="h-10 w-10 shrink-0 object-contain" />}
                {b.name}
              </a>
            </li>
          ))}
        </ul>
      )}
      {qrImage && (
        <div className={links.length > 0 ? 'hidden text-center lg:block' : 'text-center'}>
          {/* eslint-disable-next-line @next/next/no-img-element -- QPay returns the QR as base64. */}
          <img src={`data:image/png;base64,${qrImage}`} alt="QPay QR код" className="mx-auto w-56" />
          <p className="mt-2 text-[16px] text-stone-600">Банкны аппаараа уншуулна уу</p>
        </div>
      )}
      {waiting ? (
        <p className="text-center text-[16px] text-stone-600" role="status">
          Төлбөр ормогц энэ хуудас өөрөө шилжинэ.
        </p>
      ) : (
        <button type="button" onClick={() => setWaiting(true)} className="min-h-12 w-full border border-ink px-4 text-[16px] font-medium">
          Төлбөр орсныг шалгах
        </button>
      )}
      <button
        type="button"
        disabled={pending}
        className="min-h-12 w-full text-[16px] text-stone-600 underline underline-offset-4 hover:text-ink disabled:opacity-60"
        onClick={() =>
          start(async () => {
            setError(null)
            const res = await simulatePaymentAction(number, token)
            if (res.ok) router.replace(doneHref)
            else setError(res.error)
          })
        }
      >
        {pending ? 'Нээж байна…' : 'Мөнгө төлөхгүйгээр үзэх'}
      </button>
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  )
}
