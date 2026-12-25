# The shop as something to try

A visitor (a shop owner thinking about a website) must be able to buy, pay, follow the order and see
it in the admin without typing anything.

| Link | Opens |
| --- | --- |
| `/` | the shop |
| `/admin/demo` | the demo admin, no login form (`?next=/admin/orders/<id>` for one order) |
| `/?chat=1` | any page with the assistant already open |

- **Test person** (`src/lib/test-shop.ts`): filled in at checkout from the first paint and offered as
  one-tap answers in the chat. Everyone shares the phone 9900 0000, so an order placed with it is never
  found by number + phone, only by the browser that placed it.
- **Test prices** (`src/server/seed/test-prices.ts`): demo products cost 50–500₮; the realistic price
  moves to `normal_price` and is shown crossed out with «Туршилтын үнэ». Delivery is free. Applied once
  per database by `npm run db:test-prices`, by `npm run db:seed` and by the production deploy; the
  settings row `test_prices` marks it done and holds the old fees and texts. Placed orders keep their
  amounts. For a real shop seed with `npm run db:seed -- --normal-prices`.
- **A visitor's own price** (`src/server/services/demo-prices.ts`): in the demo admin a visitor may
  change a price; it counts only for that browser (product page, cards, cart, order, assistant).
- **Dates** (`src/server/services/sample-dates.ts`): the sample orders and chats are moved forward when the
  demo admin is opened, daily and on deploy, so two orders are always from today and the rest fall in the
  last two weeks.
- **Payment**: `QPAY_MODE` stays `mock`. On production the server asks Ursgal Digital's door
  (`src/server/payments/ursgal.ts`) for a real invoice of the order's own total. While the door is
  closed, fails or takes over 6 seconds, the marked simulation is shown. An order becomes `paid` only
  after the server has asked the door; «Мөнгө төлөхгүйгээр үзэх» records `simulated`. Locally the door
  is used only when `SAMPLE_PAY_URL` points at a stub.
