// Questions of five very different customers (26 Dec 2026): an aunt typing Latin, a student, a man
// buying a gift, somebody angry, somebody in the countryside.
import { describe, expect, it } from 'vitest'
import { normShopper } from '@/lib/assistant/fashion'
import { commonAnswer } from '@/server/assistant/common'
import type { ToolContext } from '@/server/assistant/tools'
import { understand } from '@/server/assistant/understand'

const product = (name: string, categorySlug: string, sizes: string[]) => ({ id: name, slug: name, name, categorySlug, sizes, minPrice: 50, maxPrice: 50, colors: [], variants: [], tags: [], material: '' })
const tc = { catalog: [product('Цамц', 'shirts', ['S', 'M', 'XL'])], categories: [{ name: 'Бүх бараа' }], details: new Map() } as unknown as ToolContext
const topic = (text: string) => commonAnswer(tc, `${text}\n${normShopper(text)}`)?.events[0] ?? null

describe('plain answers', () => {
  it('says plainly what the shop does and does not do', () => {
    expect(topic('nadad utsaar yarij zahialj bolohu')).toBe('plain:phone_order')
    expect(topic('бэлгийн хайрцагтай өгөх үү')).toBe('plain:gift_wrap')
    expect(topic('түрээслэдэг үү')).toBe('plain:rental')
    expect(topic('baraa ni original uu huuramch biz')).toBe('plain:genuine')
    expect(topic('оюутны хөнгөлөлт бий юу')).toBe('common:bargain')
    expect(topic('дээл байгаа юу цагаан сараар өмсөх')).toBe('plain:no_deel')
    expect(topic('tom biye hund taarah razmer')).toBe('plain:big_sizes')
  })
  it('hands an angry customer to a person, and a missing order to its status', () => {
    for (const s of ['Танай хүн утсаа авахгүй байна шүү дээ!!!', 'зураг дээрхээс өөр ирлээ', 'хариу өгөөч дээ 2 цаг хүлээлээ', 'мөнгөө буцааж авъя']) expect(understand(s).handoff, s).not.toBeNull()
    expect(understand('3 хоног болж байна бараа алга ямар учиртай юм').policy).toBe('tracking')
    expect(understand('маргааш төрсөн өдөр нь болно амжих уу').policy).toBe('delivery_time')
    expect(understand('цахилгаан тасардаг газар том цүнх байна уу').handoff).toBeNull()
  })
})
