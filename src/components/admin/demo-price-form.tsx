'use client'

import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { formatMoney } from '@/lib/money'
import { saveDemoPriceAction } from '@/server/actions/admin'
import { AButton, ainput } from './ui'
import { FieldError, useAdminAction } from './use-admin-action'

/** A demo visitor changes a price and sees it on the shop, in this browser only. */
export function DemoPriceForm({ productId, slug, price }: { productId: string; slug: string; price: number }) {
  const [text, setText] = useState(String(price))
  const [saved, setSaved] = useState<number | null>(null)
  const { pending, error, run } = useAdminAction()
  const value = Number(text.replace(/[\s,₮]/g, ''))
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setSaved(null)
        run(
          () => saveDemoPriceAction({ productId, price: Number.isInteger(value) ? value : 0 }),
          undefined,
          () => setSaved(value),
        )
      }}
    >
      <label htmlFor="demo-price" className="block text-[17px] font-medium">
        Үнийг сольж үзээрэй
      </label>
      <p className="mt-1 text-[15px] text-stone-600">Шинэ үнэ зөвхөн танд харагдана.</p>
      <div className="mt-3 flex gap-2">
        <span className="relative w-40">
          <input id="demo-price" inputMode="numeric" className={`${ainput} h-12 pr-8 text-[18px]!`} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!error} />
          <span className="absolute inset-y-0 right-3 grid place-items-center text-[17px] text-stone-600" aria-hidden>
            ₮
          </span>
        </span>
        <AButton type="submit" className="h-12 px-6 text-[16px]!" disabled={pending || !text.trim()}>
          {pending ? 'Хадгалж байна…' : 'Хадгалах'}
        </AButton>
      </div>
      <FieldError message={error ?? undefined} />
      {saved !== null && (
        <p role="status" className="mt-4 flex flex-wrap items-center gap-x-4 rounded-lg bg-success-soft px-4 py-1.5 text-[16px] text-success">
          <span className="py-2">Хадгаллаа: {formatMoney(saved)}</span>
          <a href={`/products/${slug}`} className="inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4">
            Сайт дээр харах <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        </p>
      )}
    </form>
  )
}
