import { ArrowUpRight } from 'lucide-react'
import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { DemoAdminButton } from '@/components/store/demo-admin-link'
import { buttonClass } from '@/components/ui/button'
import { BRAND } from '@/lib/brand'
import { EDITORIAL } from '@/lib/editorial'

export const metadata: Metadata = {
  title: 'Брэндийн тухай',
  description: `${BRAND.name}: чимээгүй тансаг өдөр тутмын хувцас. ${BRAND.agencyName}-ын хийсэн жишээ дэлгүүр.`,
  alternates: { canonical: '/about' },
}

const FEATURES = [
  ['Өнгө, хэмжээ бүрийн үлдэгдэл', 'Худалдан авагч зөвхөн байгаа хэмжээг нь сонгоно. Дууссан бол шууд харагдана.'],
  ['Захиалга андуурагдахгүй', 'Нэг барааг хоёр хүн зэрэг авахгүй. Үнэ, нийт дүнг систем өөрөө тооцно.'],
  ['Админ', 'Бараа, үнэ, үлдэгдэл, захиалга, худалдан авагч бүгд нэг дор.'],
  ['Чатбот', 'Үнэ, хэмжээ, үлдэгдлийг өдөр шөнөгүй хэлж, захиалга авна.'],
  ['QPay', 'Банкаа сонгоод шууд төлнө. Төлбөр ормогц захиалга өөрөө баталгаажна.'],
]

export default function AboutPage() {
  return (
    <>
      <section className="container-page grid items-center gap-12 pt-10 sm:pt-14 lg:grid-cols-2">
        <div>
          <p className="eyebrow text-stone-600">Брэнд</p>
          <h1 className="display mt-3 text-[44px] sm:text-[64px]">Манан шиг зөөлөн, чимээгүй</h1>
          <div className="prose-store mt-6 max-w-xl text-[17px] leading-relaxed text-charcoal">
            <p>
              {BRAND.name} («манан») бол хотын хэмнэлд зориулсан, өдөр бүр өмсөх тансаг хувцасны брэнд. Бид чанга лого, түр зуурын моодоос илүү
              материал, зүсэлт, тохь тухыг чухалчилдаг: Монгол ноолуур, нягт хөвөн, удаан эдэлгээтэй арьс.
            </p>
            <p>Өнгө нь хоорондоо зохицно. Цөөн боловч удаан өмсөх бараа.</p>
          </div>
        </div>
        <div className="relative aspect-[4/5] bg-bone">
          <Image src={EDITORIAL.heroRight.src} alt={EDITORIAL.heroRight.alt} fill preload sizes="(min-width: 1024px) 45vw, 100vw" className="object-cover" />
        </div>
      </section>

      <section className="mt-24 bg-ink text-white">
        <div className="container-page grid gap-12 py-20 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <p className="eyebrow text-white/60">Жишээ дэлгүүр</p>
            <h2 className="display mt-3 text-[36px] sm:text-[48px]">Дэлгүүр нь жишээ, систем нь жинхэнэ</h2>
            <p className="mt-5 max-w-md text-[16.5px] leading-relaxed text-white/75">
              {BRAND.name} бол {BRAND.agencyName}-ын хийсэн жишээ брэнд. Бараа нь зохиомол тул хүргэгдэхгүй. Харин захиалга,
              үлдэгдэл, админ, чатбот нь үнэхээр ажилладаг. Өөрөө захиалаад үзээрэй.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <DemoAdminButton next="/admin" label="Админыг үзэх" variant="light" />
              <a href={BRAND.orderUrl} target="_blank" rel="noopener" className={buttonClass('outline', 'lg', 'border-white text-white hover:bg-white hover:text-ink')}>
                Ийм сайт хийлгэх <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>
          <ul className="grid gap-px bg-white/10 sm:grid-cols-2">
            {FEATURES.map(([title, text]) => (
              <li key={title} className="bg-ink p-6">
                <p className="font-medium">{title}</p>
                <p className="mt-2 text-[16px] leading-relaxed text-white/70">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="container-page pt-20 text-[16px] text-stone-600">
        Зургууд: Burst (Shopify)-ийн арилжааны зориулалтаар чөлөөтэй ашиглах гэрэл зургууд.{' '}
        <Link href="/credits" className="underline underline-offset-4">
          Эх сурвалж, лицензийн жагсаалт
        </Link>
      </section>
    </>
  )
}
