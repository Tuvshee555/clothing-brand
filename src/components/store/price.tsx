'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { cn } from '@/lib/cn'
import { crossedOutPrice, formatMoney } from '@/lib/money'
import { TEST_PRICE_LABEL } from '@/lib/test-shop'

// Prices this browser changed in the demo admin, by product slug. Listing pages are cached for
// everyone, so the cards pick the visitor's own price up here, in the browser.
let own: Record<string, number> = {}
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function VisitorPricesSync({ prices }: { prices: Record<string, number> }) {
  useEffect(() => {
    own = prices
    listeners.forEach((fn) => fn())
  }, [prices])
  return null
}

/** The crossed-out normal price. Not a sale: no percentage and no «хямдрал». */
export function NormalPrice({ amount, className }: { amount: number; className?: string }) {
  return (
    <s className={cn('tabular whitespace-nowrap text-stone-600', className)}>
      <span className="sr-only">Үндсэн үнэ </span>
      {formatMoney(amount)}
    </s>
  )
}

export function CardPrice({ slug, min, max, normalPrice, className }: { slug: string; min: number; max: number; normalPrice: number | null; className?: string }) {
  const mine = useSyncExternalStore(
    subscribe,
    () => own[slug],
    () => undefined,
  )
  const from = mine ?? min
  const to = mine ?? max
  const normal = crossedOutPrice(from, normalPrice)
  return (
    <p className={cn('flex flex-wrap items-baseline gap-x-2', className)}>
      <span className="tabular whitespace-nowrap font-medium">{from === to ? formatMoney(from) : `${formatMoney(from).replace('₮', '')}–${formatMoney(to)}`}</span>
      {normal !== null && <NormalPrice amount={normal} className="text-[14px]" />}
    </p>
  )
}

/** Price block of the product page: the price asked, what the product normally costs, and why. */
export function ProductPrice({ min, max, normalPrice }: { min: number; max: number; normalPrice: number | null }) {
  const normal = crossedOutPrice(min, normalPrice)
  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="tabular text-[28px] font-medium leading-none">{min === max ? formatMoney(min) : `${formatMoney(min)} – ${formatMoney(max)}`}</span>
      {normal !== null && (
        <>
          <NormalPrice amount={normal} className="text-[17px]" />
          <span className="text-[16px] text-accent">{TEST_PRICE_LABEL}</span>
        </>
      )}
    </div>
  )
}
