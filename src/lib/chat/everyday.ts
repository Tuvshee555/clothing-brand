// Wording of everyday shopper messages the first rules missed (25 real-customer questions per
// shop, 25 Dec 2026). Pure patterns, Cyrillic and Latin; facts never come from here.
import { normalizeText, type CatalogProduct } from '@/lib/catalog-filter'

/** "хямд юу байна", "hyamd puuz": the cheapest ones, not only "хамгийн хямд". */
export const PLAIN_CHEAP = /(?:^|\s)(?:хямд|хямдхан|hyamd|hyamdhan|боломжийн\s+үнэтэй)(?=\s|$|\?)/iu

const PLACES_MN = 'архангай|баян-?\\s?өлгий|баянхонгор|булган|говь-?\\s?алтай|говьсүмбэр|дархан|дорноговь|дорнод|дундговь|завхан|орхон|өвөрхангай|өмнөговь|сэлэнгэ|төв\\s+аймаг|увс|ховд|хөвсгөл|хэнтий|эрдэнэт|чойбалсан|улаангом|даланзадгад|замын-?\\s?үүд|мөрөн|арвайхээр|сайншанд|налайх|багануур|хөдөө'
const PLACES_LATIN = 'arhangai|bayanhongor|bulgan|govi-?\\s?altai|darhan|darkhan|dornogovi|dornod|dundgovi|zavhan|zawhan|orhon|uvurhangai|ovorhangai|umnugovi|omnogovi|umnugobi|selenge|uvs|hovd|khovd|huvsgul|hovsgol|hentii|erdenet|choibalsan|dalanzadgad|zamiin\\s?uud|hudu|hodoo|huduu'
/** Sending to another town: "өмнөговь руу унаанд тавьж өгөх үү". */
export const COUNTRYSIDE = new RegExp(`(?:^|\\s)(?:${PLACES_MN}|${PLACES_LATIN})\\S*\\s+(?:руу|рүү|луу|лүү|ruu|luu|хүрг|явуул|yavuul|yawuul|hurg)|унаанд\\s+(?:тавь|тави|өг|хий)|unaand\\s+tav|шуудангаар`, 'iu')
/** "Өнөөдөр захиалвал маргааш ирэх үү?" */
export const ARRIVES_WHEN = /(?:өнөөдөр|маргааш|нөгөөдөр|onoodor|unuudur|margaash)\s+(?:\S+\s+){0,2}?(?:ир|хүр|авч\s+болох|ireh|irne|hureh|hurne)|(?:амжих|амжина|амжуул|amjih|amjuul)\S*(?=\s|$|[,.?!])/iu
/** "Захиалсан бараа ирэхгүй байна", "захиалга ямар шатандаа байна": the customer's own order. */
export const MY_ORDER = /(?:бараа|захиалга)(?:маа|\s+маань|\s+минь)?\s+(?:алга|ирэхгүй|ирээгүй|ирсэнгүй)|(?:хоног|өдөр)\s+болж\s+байна|(?:захиалг\S*|захиалсан|zahial(?:ga|san)\S*)\s+(?:\S+\s+){0,3}?(?:ирэхгүй|ирсэнгүй|ирээгүй|шатан|шатандаа|явж\s+байгаа|irehgui|irsengui|ireegui|irehgvi|shatand)/iu
/** Where the shop is, or coming to look: "хаана байдаг вэ, очиж үзэж болох уу". */
export const WHERE_IS_SHOP = /(?:хаана\s+(?:байдаг|байрла|байршил)|(?:очиж|очоод|ирж|ирээд)\s+(?:\S+\s+)?(?:үз|өмс|ав(?:ч|ах|на))|(?:^|\s)(?:утасны\s+)?дугаар(?:аа|ыг|ыгаа)?\s+(?:өгөөч|өгнө\s+үү|хэлээч|хэд\s+вэ)|утсаар\s+(?:ярь|яри)|байршил|haana\s+(?:baidag|bdag|bairla)|ochij\s+(?:uz|oms|ums))/iu
/** A delivered thing that is wrong: "ул нь салчихлаа", "уржээтэй байна", "ганц талдаа дуугарахгүй байна". */
export const BROKEN_GOODS =
  /(?:задар(?:сан|чих|даг)|(?:зургаасаа|зураг\s+дээрхээс|зурагнаас)\s+өөр|мөнгөө\s+(?:буцааж|буцаагаад)\s+(?:авъя|авья|авна|авмаар)|ийм\s+муу|арай\s+ч\s+дээ|(?:утсаа|дуудлага)\s+авахгүй|хариу\s+(?:өгөөч|өгөхгүй|өгдөггүй)|(?:цаг|өдөр)\s+хүлээ(?:лээ|сэн|ж\s+байна)|уржээтэй|урагдчих|салчих|салаад\s+(?:уна|байна)|цуурчих|хагарч|(?:ул|оёдол|товч|цахилгаан)\S*\s+(?:\S+\s+){0,3}?(?:салсан|салчих)|(?:ул|оёдол|товч)\S*\s+(?:\S+\s+){0,3}?тасар|муу(?:хай)?\s+(?:бараа\s+)?ирсэн|(?:чинь|маань|минь|авсан|ирсэн)\s+(?:\S+\s+){0,4}?(?:дуугарахгүй|ажиллахгүй|асахгүй|цэнэглэгдэхгүй)|urjeetei|uragdchih|salchih)/iu
/** "Хөл маань 25 см", "165 см 60 кг", "бүсэлхий 72 ташаа 98": which size, in body measurements. */
export const BODY_NUMBERS =
  /(?:\d{2,3}(?:[.,]\d)?\s*(?:см|sm|cm|кг|kg)(?=\s|$|[,.?!])|(?:бүсэлхий|ташаа|цээж|busel?hii|tashaa|tseej)\s*(?:\S+\s+)?\d{2,3})/iu
/** "Хамгийн үнэтэй", "hamgiin unetei". */
export const PRICIEST = /(?:hamgiin|хамгийн)\s+(?:unetei|unetai|үнэтэй|үнэ(?=\s))/iu
/** "Ноосон уу?", "арьс уу", "nooson uu": what it is made of. */
export const MADE_OF = /(?:ноос(?:он)?|арьс(?:ан)?|хөвөн|ноолуур(?:ан)?|маалинга|торго(?:н)?|nooson|noos|arisan|ars|huvun)\s+(?:нь\s+|ni\s+)?(?:уу|үү|юу|uu|yu|мөн\s+үү)/iu
/** "Томдохгүй биз", "40 41-ийн хооронд": is this the right size. */
export const SIZE_WORRY = /(?:томд(?:о|чих)|жижигд(?:э|чих)|tomd(?:o|ch)|jijigd|\d{2}\s*[-,]?\s*(?:ба\s+)?\d{2}\S*(?:\s+iin)?\s+(?:хооронд|завсар|дунд|hoorond))/iu
/** Buying for someone: "эхнэртээ", "ээждээ", "нөхөртөө". */
export const FOR_WOMEN = /(?:^|\s)(?:эхнэр|ээж|эгч|эмээ|найз\s+охин|ehner|eej(?=\s|d|i)|egch)/iu
export const FOR_MEN = /(?:^|\s)(?:нөхөр|нөхрө|аав|өвөө|найз\s+залуу|nuhur|nohor|aav)/iu

/** Latin spellings of what is measured, so the chart can be read: "hul maan 25 sm". */
export function measurementText(text: string): string {
  return text
    .replace(/(\d)\s*sm(?=\s|$|[,.?!])/giu, '$1 см')
    .replace(/(^|\s)(?:hul|hol|xul)(?=\s)/giu, '$1хөл')
    .replace(/(^|\s)(?:busilhii|buselhii|bvselhii)(?=\s)/giu, '$1бүсэлхий')
    .replace(/(^|\s)tashaa(?=\s)/giu, '$1ташаа')
    .replace(/(^|\s)(?:tseej|ceej)(?=\s)/giu, '$1цээж')
}

/** Kinds sold in a mixed category: only products with one of these words in the name are meant. */
const KIND_NAMES: Record<string, string[]> = {
  ороолт: ['ороолт'],
  цүнх: ['цүнх', 'клатч'],
  малгай: ['малгай', 'кепи', 'бейсболк'],
  бүс: ['бүс'],
  пальто: ['пальто'],
  пуховик: ['пуховик'],
  хантааз: ['хантааз'],
  майк: ['майк'],
  блуз: ['блуз'],
  клатч: ['клатч'],
  пиджак: ['пиджак', 'жакет'],
}
/** For a kind in a mixed category, is this product that kind? null = the category decides. */
export function isNamedKind(p: Pick<CatalogProduct, 'name'>, word: string): boolean | null {
  const stems = KIND_NAMES[word]
  if (!stems) return null
  const words = normalizeText(p.name).split(' ')
  return words.some((w) => stems.some((s) => (s.length >= 4 ? w.startsWith(s) : w === s)))
}
