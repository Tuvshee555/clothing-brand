import { BRAND } from '@/lib/brand'
import { adminDemoHref } from '@/lib/admin-link'
import { OpenChatButton } from './open-chat-button'

const item = 'inline-flex h-11 items-center whitespace-nowrap underline decoration-white/40 underline-offset-4 hover:decoration-white'

/** The one sample line on every page: what this is, its admin, its chatbot, and how to order a site like it. */
export function SampleBar({ offer }: { offer?: string }) {
  return (
    <div className="sample-bar bg-ink text-white">
      <div className="container-page flex h-11 items-center justify-between gap-x-2 text-[14px] tracking-[-0.02em] max-[380px]:tracking-[-0.04em] max-sm:px-3 sm:justify-center sm:gap-x-8 sm:text-[15px] lg:justify-end">
        {offer && <p className="mr-auto hidden truncate text-white/80 lg:block">{offer}</p>}
        <span className="whitespace-nowrap text-white/75">Жишээ сайт</span>
        <a href={adminDemoHref()} className={item}>
          Админыг үзэх
        </a>
        <OpenChatButton className={item}>Чатбот</OpenChatButton>
        <a href={BRAND.orderUrl} target="_blank" rel="noopener" className={`${item} font-medium`}>
          Ийм сайт хийлгэх
        </a>
      </div>
    </div>
  )
}
