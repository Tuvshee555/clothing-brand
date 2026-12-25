'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Alert, Spinner } from '@/components/ui/feedback'
import { formatMoney } from '@/lib/money'
import { SAMPLE_PAYMENT_LINE } from '@/lib/test-shop'
import { checkPaymentAction, retryInvoiceAction, simulatePaymentAction } from '@/server/actions/store'

/** A deliberately non-scannable pattern standing in for a QR code in the demo. */
function DemoQr() {
  const finder = (x: number, y: number, x0: number, y0: number) => {
    const dx = x - x0
    const dy = y - y0
    if (dx < 0 || dy < 0 || dx > 6 || dy > 6) return null
    return dx === 0 || dy === 0 || dx === 6 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)
  }
  const cells = Array.from({ length: 21 * 21 }, (_, i) => {
    const x = i % 21
    const y = Math.floor(i / 21)
    const f = finder(x, y, 0, 0) ?? finder(x, y, 14, 0) ?? finder(x, y, 0, 14)
    return f ?? (x * 7 + y * 13 + x * y) % 5 < 2
  })
  return (
    <div className="relative mx-auto w-48">
      <div className="grid grid-cols-[repeat(21,1fr)] gap-0 border-8 border-white bg-white opacity-35" aria-hidden>
        {cells.map((on, i) => (
          <span key={i} className={on ? 'aspect-square bg-ink' : 'aspect-square bg-white'} />
        ))}
      </div>
      <span className="absolute inset-0 m-auto grid h-12 w-36 place-items-center bg-ink text-[11px] font-medium uppercase tracking-[0.14em] text-white">
        Жишээ QR
      </span>
    </div>
  )
}

// The banks a QPay invoice lists for paying on a phone. In the sample shop, choosing
// one stands in for that bank's app confirming the payment. Plain letters, not the banks' logos.
const DEMO_BANKS = [
  { name: 'Хаан банк', mark: 'Х', color: '#0b6b52' },
  { name: 'Голомт банк', mark: 'Г', color: '#1f4e8c' },
  { name: 'ХХБ', mark: 'ХХ', color: '#24417a' },
  { name: 'Төрийн банк', mark: 'Т', color: '#a33a2c' },
  { name: 'Хас банк', mark: 'ХА', color: '#8a5a12' },
  { name: 'MonPay', mark: 'M', color: '#5b3a86' },
] as const

export function PaymentPanel({
  number,
  token,
  total,
  mode,
  hasInvoice,
  qrImage,
}: {
  number: string
  token: string | null
  total: number
  mode: 'mock' | 'sandbox' | 'production'
  hasInvoice: boolean
  qrImage: string | null
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [bank, setBank] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'danger' | 'info'; text: string } | null>(null)

  if (!hasInvoice) {
    return (
      <div className="space-y-3">
        <Alert tone="warning">Төлбөрийн нэхэмжлэх үүсээгүй байна.</Alert>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await retryInvoiceAction(number, token)
              if (!res.ok) setMessage({ tone: 'danger', text: res.error })
            })
          }
        >
          Нэхэмжлэх дахин үүсгэх
        </Button>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {mode === 'mock' ? (
        <>
          <p className="border border-info/25 bg-info-soft px-4 py-3 text-[16px] font-medium text-info">{SAMPLE_PAYMENT_LINE}</p>
          <div className="grid grid-cols-2 gap-2.5">
            {DEMO_BANKS.map((b) => (
              <button
                key={b.name}
                type="button"
                disabled={pending}
                className="flex min-h-16 items-center gap-3 border border-stone-300 bg-white px-3 py-2 text-left text-[16px] font-medium leading-tight transition hover:border-ink disabled:opacity-60"
                onClick={() => {
                  setBank(b.name)
                  start(async () => {
                    setMessage(null)
                    const res = await simulatePaymentAction(number, token)
                    if (!res.ok) {
                      setMessage({ tone: 'danger', text: res.error })
                      return
                    }
                    router.replace(`/orders/${number}?${new URLSearchParams({ ...(token ? { t: token } : {}), done: '1' })}`)
                  })
                }}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center text-[15px] font-medium text-white" style={{ backgroundColor: b.color }} aria-hidden>
                  {pending && bank === b.name ? <Spinner /> : b.mark}
                </span>
                {b.name}
              </button>
            ))}
          </div>
          {/* A phone cannot scan its own screen: the QR is for the big screen, as on a real QPay invoice. */}
          <div className="hidden space-y-2 pt-2 text-center lg:block">
            <DemoQr />
            <p className="tabular text-[16px] font-medium">{formatMoney(total)}</p>
          </div>
        </>
      ) : (
        <>
          {qrImage && (
            // eslint-disable-next-line @next/next/no-img-element -- QPay returns the QR as a base64 data URL.
            <img src={`data:image/png;base64,${qrImage}`} alt="QPay QR код" className="mx-auto w-48" />
          )}
          <p className="text-center text-[16px] text-stone-600">Банкны аппликейшнээрээ QR кодыг уншуулж төлнө үү.</p>
          <Button
            variant="outline"
            className="w-full"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await checkPaymentAction(number, token)
                if (!res.ok) setMessage({ tone: 'danger', text: res.error })
                else if (res.data.status !== 'paid') setMessage({ tone: 'info', text: 'Төлбөр хараахан ороогүй байна.' })
              })
            }
          >
            Төлбөр шалгах
          </Button>
        </>
      )}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </div>
  )
}
