// Everyday questions real customers ask that are not about one product (25 Dec 2026 run).
import { describe, expect, it } from 'vitest'
import { normShopper } from '@/lib/assistant/fashion'
import type { CatalogProduct } from '@/lib/catalog-filter'
import { isNamedKind, measurementText } from '@/lib/chat/everyday'
import { commonAnswer, sizesOf } from '@/server/assistant/common'
import type { ToolContext } from '@/server/assistant/tools'
import { understand } from '@/server/assistant/understand'

const product = (name: string, minPrice: number, sizes: string[]) => ({ name, slug: name, minPrice, maxPrice: minPrice, sizes }) as unknown as CatalogProduct
const tc = { catalog: [product('Цамц', 200, ['S', 'M']), product('Оймс', 50, ['26', '27', '28', '30'])] } as unknown as ToolContext
const topic = (text: string) => commonAnswer(tc, `${text}\n${normShopper(text)}`)?.events[0] ?? null

describe('everyday questions', () => {
  it('answers bargaining, bank accounts, receipts, jobs and paying in parts', () => {
    for (const s of ['үнээ жаахан буулгаач', 'үнэ буух уу', '2 юм авбал хямдруулах уу', 'une buulgah uu']) expect(topic(s), s).toBe('common:bargain')
    for (const s of ['данс өгөөч шилжүүлье', 'dans ru shiljuulj boloh uu dansaa yawulaach', 'данс руу шилжүүлж болох уу']) expect(topic(s), s).toBe('common:transfer')
    for (const s of ['и-баримт байгаа юу', 'ибаримт гаргах уу', 'ebarimt ogoh uu']) expect(topic(s), s).toBe('common:receipt')
    for (const s of ['ажлын байр байгаа юу', 'танайд худалдагч авах уу', 'ажилд хүн авч байгаа юу']) expect(topic(s), s).toBe('common:job')
    for (const s of ['лизингээр өгөх үү', 'zeeleer avch boloh uu']) expect(topic(s), s).toBe('common:instalments')
  })
  it('leaves product questions alone and quotes only catalogue prices', () => {
    for (const s of ['хямд цамц байна уу', 'өвлийн ажлын ботинк хэд вэ', 'ажилд өмсөх цамц', 'хар цамц M байгаа юу', 'хүргэлт хэд вэ']) expect(topic(s), s).toBeNull()
    expect(commonAnswer(tc, 'үнэ буулгах уу')?.text).toContain('50₮')
  })
  it('hears other towns, broken goods, the shop address and an own order', () => {
    expect(understand('өмнөговь руу унаанд тавьж өгөх үү').policy).toBe('delivery')
    expect(understand('erdenet ruu yavuulah uu').policy).toBe('delivery')
    expect(understand('өнөөдөр захиалвал маргааш ирэх үү').policy).toBe('delivery_time')
    expect(understand('zahialsan baraa irehgui bna hezee ireh we').policy).toBe('tracking')
    expect(understand('haana baidag we ochij uzej boloh uu').policy).toBe('contact')
    expect(understand('утсаар ярьж болох уу дугаараа өгөөч').policy).toBe('contact')
    expect(understand('hulgana utasgui hed we').policy).toBeNull()
    expect(understand('гутлын ул нь 3 хоногт салчихлаа').handoff).toBe('complaint')
    expect(understand('тоглоомын ноутбук видео карт нь юу вэ').policy).toBeNull()
  })
  it('reads cheap words, Latin measurements, kinds and size runs', () => {
    expect(understand('hyamd yum yu bna').cheapest).toBe(true)
    expect(measurementText('hul maan 25 sm hed razmer')).toBe('хөл maan 25 см hed razmer')
    expect(isNamedKind({ name: 'Торгон ороолт' }, 'цүнх')).toBe(false)
    expect(isNamedKind({ name: 'Өндөр бүсэлхийтэй жинс' }, 'бүс')).toBe(false)
    expect(sizesOf(tc.catalog)).toEqual(['S', 'M', '26–28', '30'])
  })
})
