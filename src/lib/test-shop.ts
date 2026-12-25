// This is a sample shop that visitors try with test prices: a product costs 50–500₮ and its
// normal price stays visible beside it, crossed out. Everything the storefront, the admin and
// the assistant say about "this is a sample" lives here.
//
// A real shop copied from this project has no normal prices in its database (`normal_price` is
// null) and real delivery fees, so none of the test wording about prices or delivery appears.

export const TEST_PRICE_LABEL = 'Туршилтын үнэ'
/** Said once near the pay button and on the product page. */
export const SAMPLE_SHOP_LINE = 'Энэ бол жишээ дэлгүүр. Бараа нь жинхэнэ биш, захиалга хүргэгдэхгүй.'
export const FREE_DELIVERY_LINE = 'Туршилт тул хүргэлт үнэгүй'
export const SAMPLE_PAYMENT_LINE = 'Жишээ төлбөр, мөнгө шилжихгүй'

/** The person already filled in at checkout, so an order takes one press. */
export const TEST_PERSON = {
  name: 'Болд (туршилт)',
  phone: '9900 0000',
  email: '',
  region: 'ub' as const,
  district: 'Сүхбаатар',
  khoroo: '1',
  line: 'Туршилтын хаяг, 12-р байр, 34 тоот',
}

/**
 * Everyone who tries the shop shares this phone number, so an order placed with it can never be
 * opened by "order number + phone": only the browser that placed it (or its own link) may.
 */
export const TEST_PHONE = TEST_PERSON.phone.replace(/\D/g, '')

/** Normal price below → test price. Dearer goods cost a little more, never above 500₮. */
const TEST_PRICE_BANDS: readonly [below: number, price: number][] = [
  [90_000, 50],
  [150_000, 100],
  [230_000, 200],
  [450_000, 300],
]
const TOP_TEST_PRICE = 500

export function testPriceFor(normalPrice: number): number {
  return TEST_PRICE_BANDS.find(([below]) => normalPrice < below)?.[1] ?? TOP_TEST_PRICE
}

/** Texts stored before the shop became a test shop, in words a buyer knows ("жишээ", never "демо"). */
export function plainWords(text: string): string {
  return text
    .replace(/ ?\((?:портфолио )?демо\)/giu, '')
    .replace(/Демо тайлбар: энэ нь жишээ нөхцөл бөгөөд бодит худалдаа хийгдэхгүй\./gu, 'Жишээ дэлгүүр тул бараа үнэхээр хүргэгдэхгүй.')
    .replace(/Демо тайлбар: энэ бол портфолио демо\./gu, 'Энэ бол жишээ дэлгүүр.')
    .replace(/Демо тайлбар: /gu, 'Жишээ дэлгүүр: ')
    .replace(/Демо захиалгууд/gu, 'Таны захиалгууд')
}
