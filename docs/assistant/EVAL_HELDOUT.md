# Held-out Mongolian evaluation — catalogue mode

Written after the engine was tuned on the main set and run without tuning against it (`ASSISTANT_EVAL_HELDOUT=1`). Cases: `tests/eval/heldout-cases.ts`. Misses are reported as they are.

**30 / 30 passed.**

| Category | Passed |
| --- | --- |
| cyrillic | 10 / 10 |
| latin | 8 / 8 |
| informal | 5 / 5 |
| context | 3 / 3 |
| handover | 2 / 2 |
| ordering | 2 / 2 |

| Case | Conversation | Result |
| --- | --- | --- |
| h-cy-1 | Зузаан свитшот хэдэн төгрөг вэ? | pass |
| h-cy-2 | Ноосон тартан ороолт бий юу? | pass |
| h-cy-3 | Арьсан тор цүнх ямар өнгөнүүдтэй вэ? | pass |
| h-cy-4 | Өвлийн пуховик L размер үлдсэн үү? | pass |
| h-cy-5 | Эрэгтэй ноосон пальто хүрэн өнгөөр XXL байгаа юу? | pass |
| h-cy-6 | Судалтай сүлжмэл цамц угааж болох уу? | pass |
| h-cy-7 | Хөнгөн салхины хүрэм ямар хэмжээтэй байдаг вэ? | pass |
| h-cy-8 | 250 мянгаас доош ямар хүрэм байна? | pass |
| h-cy-9 | Улаанбаатар дотор хүргэлт хэдэн өдөр болох вэ? | pass |
| h-cy-10b | Авсан өмд маань жижиг байвал сольж болох уу? | pass |
| h-la-1 | zuzaan svitshot hed ve | pass |
| h-la-2b | saaral sviter S bga yu | pass |
| h-la-3 | ugluunii hurgelt bga yu | pass |
| h-la-4 | arsan tsunh hed ve | pass |
| h-la-5 | ene palito ymar materialtai ve | pass |
| h-la-6 | jins 28 razmer bga yu | pass |
| h-la-7 | hamgiin unetei palito ali ve | pass |
| h-la-8b | darhan ruu hurguuleh bolomjtoi yu | pass |
| h-in-1 | свитшот хар L бнуу | pass |
| h-in-2 | тартан ороолт хэд | pass |
| h-in-3 | пуховик ямар өнгөтэй | pass |
| h-in-4 | бүс 105 бий юу | pass |
| h-in-5 | хамгийн хямд малгай | pass |
| h-cx-1 | Арьсан тор цүнх хэд вэ? → Хар нь байгаа юу? | pass |
| h-cx-2 | Ямар малгай байна? → 2 хэд вэ? | pass |
| h-cx-3 | Эрэгтэй ноосон пальто → хүрэн нь ямар хэмжээтэй байна? | pass |
| h-ho-1 | Хариулт чинь буруу байна, хүнтэй ярья | pass |
| h-ho-2 | Хүргэлт ирээгүй, гомдолтой байна | pass |
| h-or-1 | Зузаан свитшот хар M нэгийг авъя | pass |
| h-or-2 | Ноосон кепи малгай 2 ширхэг захиалъя | pass |
