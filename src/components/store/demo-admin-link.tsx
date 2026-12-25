import { ArrowUpRight } from 'lucide-react'
import { buttonClass, type ButtonVariant } from '@/components/ui/button'
import { adminDemoHref } from '@/lib/admin-link'

/** One press into the demo admin at `next`, no login form. A plain <a>, so it is never prefetched. */
export function DemoAdminButton({ next, label = 'Админ дээр яаж ирснийг үзэх', variant = 'outline', className }: { next: string; label?: string; variant?: ButtonVariant; className?: string }) {
  return (
    <a href={adminDemoHref(next)} className={buttonClass(variant, 'lg', className)}>
      <span className="whitespace-normal text-center leading-tight">{label}</span> <ArrowUpRight className="h-5 w-5 shrink-0" aria-hidden />
    </a>
  )
}
