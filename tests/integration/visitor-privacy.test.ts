// The sample admin is open to everyone, so it must never show one visitor what another one typed:
// not in lists, not by address, not by searching for the name or the phone.
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as t from '@/server/db/schema'
import { addToCart } from '@/server/services/cart'
import { placeOrder } from '@/server/services/checkout'
import { loadCatalog } from '@/server/queries/catalog'
import { startChat } from './chat-helpers'
import { checkoutDetails, createTestDb, ctx, demoActor, visitor, type TestDb } from './helpers'

const held = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/server/db', () => ({ db: new Proxy({}, { get: (_, key) => (held.db as Record<PropertyKey, unknown>)[key] }) }))

const NAME = 'Нууцтуяа'
const PHONE = '88123457'
const ADDRESS = '17-р хороо, Нууц гудамж 3'
const secrets = [NAME, PHONE, ADDRESS, 'Нууц гудамж']

let db: TestDb
let cleanup: () => Promise<void>
let admin: typeof import('@/server/queries/admin')
let chats: typeof import('@/server/queries/assistant-admin')

beforeAll(async () => {
  ;({ db, cleanup } = await createTestDb())
  held.db = db
  admin = await import('@/server/queries/admin')
  chats = await import('@/server/queries/assistant-admin')
})
afterAll(() => cleanup())

describe('what one visitor typed', () => {
  it('is never shown to another visitor of the open admin, and stays visible to its writer', async () => {
    const [writer, reader] = [visitor(), visitor()]
    const [product] = await loadCatalog(db)
    await addToCart(db, writer, { variantId: product.variants.find((v) => v.stock > 1)!.id, quantity: 1 })
    const placed = await placeOrder(ctx(db), writer, { ...checkoutDetails, name: NAME, phone: PHONE, address: ADDRESS })
    const chat = startChat(db, writer)
    await chat.say(`Сайн байна уу, намайг ${NAME} гэдэг, ${PHONE}, ${ADDRESS}`)
    await chat.say('Ажилтантай ярих')

    const [order] = await db.select().from(t.orders).where(eq(t.orders.number, placed.number))
    const everything = async (visitorKey: string) => {
      const actor = await demoActor(db, visitorKey)
      return JSON.stringify([
        await admin.getDashboard(actor),
        await admin.listOrders(actor, {}),
        await admin.listOrders(actor, { q: PHONE }),
        await admin.listOrders(actor, { q: NAME }),
        await admin.getOrderDetail(actor, order.id),
        await admin.listInventoryHistory(actor, {}),
        await admin.listCustomers(actor, {}),
        await admin.listCustomers(actor, { q: PHONE }),
        await admin.getCustomer(actor, order.customerId!),
        await chats.getAssistantOverview(actor),
        await chats.listConversations(actor, {}),
        await chats.listConversations(actor, { q: NAME }),
        await chats.listConversations(actor, { filter: 'attention' }),
        await chats.getConversationDetail(actor, chat.conversationId!),
        await chats.listHandovers(actor, { status: 'all' }),
        await chats.listInquiries(actor, {}),
        await chats.getKnowledge(),
        await chats.getAnalytics(actor, 30),
        await chats.listActivity(actor),
        await chats.latestTestConversation(actor),
      ])
    }

    const own = await everything(writer)
    for (const s of [NAME, PHONE, ADDRESS, order.number]) expect(own).toContain(s)
    const others = await everything(reader)
    for (const s of [...secrets, order.number]) expect(others).not.toContain(s)
    // A browser without a visitor cookie sees the invented data only.
    const actor = { ...(await demoActor(db, '')), visitorKey: null }
    expect(JSON.stringify([await admin.listOrders(actor, {}), await admin.listCustomers(actor, {}), await chats.listConversations(actor, {})])).not.toMatch(new RegExp(secrets.join('|')))
  })
})
