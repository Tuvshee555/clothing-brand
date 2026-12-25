// What five very different customers asked first (26 Dec 2026: an aunt of 55 typing Latin, a student,
// a man buying a gift, somebody angry, somebody in the countryside). Questions with one plain answer,
// or with a list the catalogue itself can give. Products, sizes and prices always come from the
// catalogue; a thing this shop does not do is said plainly instead of «not found».
import type { CatalogProduct } from '@/lib/catalog-filter'
import { SAMPLE_SHOP_LINE } from '@/lib/test-shop'
import { listAnswer, type Answer } from './answers'
import type { ToolContext } from './tools'

const PHONE_ORDER = /(?:утсаар|залгаж|залгаад|utsaar|zalgaj)\s+(?:\S+\s+){0,2}(?:захиал|авч|zahial|zahil)/iu
const GIFT_WRAP = /(?:(?:бэлг(?:ийн|энд)|бэлэг|belgiin|beleg)\S*\s+(?:\S+\s+)?(?:хайрцаг|боодол|уут|боо|савла|hairtsag|hairchag|boodol|boo)|(?:боож|савлаж|баглаж|booj|savlaj)\s+(?:өг|ug|og))/iu
const RENTAL = /(?:түрээс|turees|\brent)/iu
const GENUINE = /(?:original|оригинал|оргинал|хуурамч|хувилмал|\bкопи|replica|huuramch|huvilmal|жинхэнэ\s+(?:эсэх|бараа)|fake\b)/iu
const FOR_CHILDREN = /(?:хүүхэд|хүүхд|huuhed|huuhd)/iu
const BIG_BODY = /(?:том|бүдүүн|тарган|tom|buduun|targan)\s+(?:бие|biy|biye|хүн|hun)/iu
const WHICH_COLOR_SUITS = /(?:ямар\s+өнгө\S*\s+(?:\S+\s+){0,2}(?:мо(?:о)?д|зох|таар|загвар)|(?:цайвар|хар|бор|шар)\s+арьстай)/iu
/** 34.5–48.5 only: «25.5 см» is the length of a foot, and the size chart answers that. */
const HALF_SIZE = /(?:half\s*size|хагас\s+(?:размер|хэмжээ)|(?:^|\s)(?:3[4-9]|4[0-8])[.,]5(?!\s*(?:см|sm|cm|кг|kg))(?=\s|$|[,.?!]))/iu
const CARE_LEATHER = /(?:арчл|арчил|тосло|archl|archil|toslo)/iu
const SILK = /(?:торго|torgo)/iu
const WASH = /(?:угаа|ugaa)/iu
const DEEL = /(?:^|\s)(?:дээл|deel)(?:тэй|ний|нүүд|ийг|)(?=\s|$|[,.?!])/iu
const PHONE = /(?:^|\s)(?:гар\s+|gar\s+|ухаалаг\s+)?(?:утас|утасны\s+төрөл|utas)(?=\s|$|[,.?!])/iu
const PHONE_CALL = /(?:дугаар|залга|ярь|яри|холбогд|тэй|ажилла|таар|авахгүй|алга|dugaar|zalga|yari|holbo|taar|avahgui)/iu
const SOLAR = /(?:нарны\s+(?:зай|эрчим|цэнэг)|нараар\s+цэнэг|narnii|\bsolar)/iu
const WATCH = /(?:^|\s)(?:цаг|tsag)\s+(?:авч\s+өг|авмаар|авах\s+гэ|бэлэг|avch\s+[ou]g|avmaar|beleg)/iu
const ON_THE_WAY = /(?:замд(?:аа)?|хүргэлт\S*\s+(?:үед|явц)|zamd)\s+(?:\S+\s+){0,2}(?:эвдэр|хагар|гэмт|evder|hagar|gemt)/iu

/** "Зөөлөн, эвтэйхэн", "бат бөх", "хуриманд өмсөх": products whose own description says so. */
const DESCRIBED: { ask: RegExp; unless?: RegExp; says: RegExp; word: string }[] = [
  { ask: /(?:өвдөг|хөл\s+өвд|ядрахгүй|эвтэйхэн|зөөлөн\s+(?:гутал|пүүз|ултай)|ovdog|ovdug|uvdug|ovddog|evtei|zoolon\s+gutal|zuulun\s+gutal)/iu, says: /(?:зөөлөн|хөнгөн|ядраа?хгүй|дэвсгэр|уян)/iu, word: 'Зөөлөн, хөнгөн' },
  { ask: /(?:бат\s+бөх|бөх\s+гутал|малч(?:ин|ны)|барилга(?:д|ын)|bat\s+boh|malchin)/iu, says: /(?:бат\s+бөх|ажлын\s+ботинк|аяллын\s+ботинк|явган\s+аял)/iu, word: 'Бат бөх' },
  { ask: /(?:хурим|төгсөлт|үдэшлэг|гоёл|ёслол|hurim|togsolt|tugsult|udeshleg)/iu, unless: /(?:даашинз|daashinz|гутал|gutal|пүүз|цамц|tsamts|банзал|цүнх|пиджак|хүрэм|майк)/iu, says: /(?:хурим|үдш|үдэш|оройн|баяр|гоёл|ёслол)/iu, word: 'Хурим, баярт тохирох' },
]

const text = (tc: ToolContext, p: CatalogProduct) => `${p.name} ${p.shortDescription ?? ''} ${tc.details.get(p.id)?.description ?? ''} ${p.material ?? ''}`
const forKids = (p: CatalogProduct) => p.categorySlug === 'kids' || /нярай|хүүхд/iu.test(p.name)

export function plainAnswer(tc: ToolContext, probe: string, sizes: (products: CatalogProduct[]) => string[]): Answer | null {
  if ((tc as { lang?: string }).lang === 'en') return null
  const say = (topic: string, lines: string[], suggestions = ['Ямар бараа байна?', 'Яаж захиалах вэ?']): Answer => ({ text: lines.join('\n'), productIds: [], actions: [], suggestions, events: [`plain:${topic}`] })
  const list = (topic: string, products: CatalogProduct[], heading: string): Answer => ({ ...listAnswer(tc, products, heading), events: [`plain:${topic}`, 'search'] })
  const kinds = () => `Манайд: ${tc.categories.map((c) => c.name.toLowerCase()).join(', ')} байна.`
  const sells = (re: RegExp) => tc.catalog.some((p) => re.test(p.name) || re.test(p.categorySlug))
  const devices = sells(/ноутбук|чихэвч/iu)
  const shoes = sells(/гутал|пүүз|ботинк/iu)

  if (PHONE_ORDER.test(probe)) return say('phone_order', ['Утсаар захиалга авдаггүй. Сайтаас эсвэл энд чатаар захиална.', 'Энд бол барааныхаа нэрийг бичээд «авъя» гээрэй, би үлдсэнийг нь хэлье.'])
  if (GIFT_WRAP.test(probe)) return say('gift_wrap', ['Бэлгийн хайрцаг, боодол одоогоор байхгүй.', 'Бэлэг сонгоход тусалъя: хэнд, хэдэн төгрөгт багтаах вэ?'], ['Бэлэг санал болгооч', 'Хамгийн хямд нь аль вэ?'])
  if (RENTAL.test(probe)) return say('rental', ['Түрээслэдэггүй, зөвхөн зарна.'])
  if (GENUINE.test(probe)) return say('genuine', [SAMPLE_SHOP_LINE])
  if (ON_THE_WAY.test(probe)) return say('damaged_on_the_way', ['Замд эвдэрсэн, гэмтсэн бол хүлээж авсан даруйдаа зургийг нь аваад энд бичээрэй. Сольж өгнө эсвэл мөнгийг нь буцаана.', 'Энэ бол жишээ дэлгүүр тул бараа үнэхээр явахгүй.'], ['Буцаах нөхцөл ямар вэ?', 'Хүргэлт хэд хоног вэ?'])

  if (devices) {
    if (SOLAR.test(probe)) {
      const banks = tc.catalog.filter((p) => /пауэр\s*банк/iu.test(p.name))
      return banks.length ? list('no_solar', banks, 'Нарны зайгаар цэнэглэгч алга. Цахилгаангүй газар авч явахад:') : say('no_solar', ['Нарны зайгаар цэнэглэгч алга.'])
    }
    if (PHONE.test(probe) && !PHONE_CALL.test(probe) && !sells(/гар\s+утас/iu)) return { ...say('no_phones', ['Гар утас манайд алга.', kinds()]), events: ['plain:no_phones', 'not_in_catalogue'] }
    const watches = tc.catalog.filter((p) => p.categorySlug === 'wearables')
    if (WATCH.test(probe) && watches.length) return list('watches', watches, 'Ухаалаг цаг, бугуйвч:')
    return null
  }

  if (shoes) {
    if (HALF_SIZE.test(probe)) {
      const all = sizes(tc.catalog.filter((p) => !forKids(p)))
      return say('half_size', [`Хагас размер байхгүй, бүтэн размер бий: ${all.join(', ')}.`, 'Хооронд нь байвал том талыг нь аваарай. Таарахгүй бол сольж болно.'], ['Размер солих уу?', 'Хэмжээний хүснэгт'])
    }
    if (CARE_LEATHER.test(probe)) return say('care', ['Чийгтэй зөөлөн алчуураар арчаад, арьсны тосоор тослоорой. Угаалгын машинд хийж болохгүй, халуун газар бүү хатаа.', 'Илгэн гутлыг тослохгүй, зөөлөн сойзоор цэвэрлэнэ. Гутал бүрийн заавар хуудсанд нь бий.'])
  } else {
    if (DEEL.test(probe) && !sells(/дээл/iu)) return say('no_deel', ['Дээл манайд алга.', kinds()])
    if (SILK.test(probe) && WASH.test(probe)) return say('care', ['Торгон хувцсыг хүйтэн усанд гараар, зөөлөн угаана. Мушгихгүй, сүүдэрт хатаагаад сул халуунаар индүүднэ.', 'Бараа бүрийн угаах заавар хуудсанд нь бий.'])
    if (WHICH_COLOR_SUITS.test(probe)) return say('color_advice', ['Цайвар арьсанд улаан, ногоон, хар хөх зэрэг тод өнгө сайхан зохидог. Бор арьсанд цагаан, цөцгий, шаргал өнгө.', 'Аль өнгийг нь үзэх вэ? Өнгө, төрлөө бичвэл жагсаая.'], ['Улаан өнгөтэй юу байна?', 'Ногоон өнгөтэй юу байна?'])
    if (BIG_BODY.test(probe)) return say('big_sizes', [`Хэмжээ: ${sizes(tc.catalog).filter((s) => !/^\d+$/.test(s)).join(', ')}.`, 'Цээж, бүсэлхий, ташаагаа хэмжээд бичвэл таарах хэмжээг хүснэгтээс хэлье.'], ['Хэмжээний хүснэгт', 'Хэмжээ солих нөхцөл'])
  }
  for (const { ask, unless, says, word } of DESCRIBED) {
    // «Хуриманд өмсөх даашинз» names its kind: the catalogue search answers that better.
    if (!ask.test(probe) || unless?.test(probe)) continue
    const kids = FOR_CHILDREN.test(probe)
    const found = tc.catalog.filter((p) => forKids(p) === kids && says.test(text(tc, p)))
    if (found.length) return list('described', found, `${word}:`)
  }
  return null
}
