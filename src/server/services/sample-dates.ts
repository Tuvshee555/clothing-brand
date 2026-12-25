// Keeps the demo admin looking like a shop that is open today. The sample orders and sample
// chats were written once by the seed, so their dates grow old; this moves them forward so the
// newest are always from today and the rest are spread over the last two weeks. Only rows marked
// as samples move (orders.source "seed", chat channel "sample"); what visitors do is never touched.
//
// Runs when someone opens the demo admin, in the daily housekeeping and on deploy. It does the
// work at most once every few hours and is safe to repeat: targets are absolute, not added up.
import { desc, eq, sql } from 'drizzle-orm'
import type { Database } from '@/server/db/client'
import * as t from '@/server/db/schema'

const KEY = 'sample_dates'
const FRESH_MS = 3 * 3_600_000
const UB_OFFSET_MS = 8 * 3_600_000
const DAY_MS = 86_400_000

/** Newest order first: how many days ago it was placed, and the Ulaanbaatar hour and minute. */
const PLAN: readonly [daysAgo: number, hour: number, minute: number][] = [
  [0, 0, 0], [0, 0, 0], [1, 19, 42], [2, 13, 8], [3, 20, 15], [4, 11, 36], [5, 17, 21],
  [6, 12, 54], [7, 21, 3], [8, 10, 47], [9, 18, 29], [10, 14, 12], [12, 16, 50], [13, 12, 5],
]

/** Start of the Ulaanbaatar day `now` falls in, as an instant. */
function dayStart(now: Date): number {
  return Math.floor((now.getTime() + UB_OFFSET_MS) / DAY_MS) * DAY_MS - UB_OFFSET_MS
}

/** When the sample order of this rank (0 = newest) should have been placed. */
export function sampleOrderTime(rank: number, now: Date): Date {
  const start = dayStart(now)
  // Today's two: a little while ago, but never before midnight.
  if (rank === 0) return new Date(Math.max(start + 60_000, now.getTime() - 38 * 60_000))
  if (rank === 1) return new Date(Math.max(start, now.getTime() - 164 * 60_000))
  const [daysAgo, hour, minute] = PLAN[rank] ?? [rank, 13, 0]
  return new Date(start - daysAgo * DAY_MS + (hour * 60 + minute) * 60_000)
}

export async function refreshSampleDates(db: Database, now = new Date()): Promise<boolean> {
  const [last] = await db.select({ value: t.settings.value }).from(t.settings).where(eq(t.settings.key, KEY)).limit(1)
  const at = Date.parse((last?.value as { at?: string } | undefined)?.at ?? '')
  if (at <= now.getTime() && now.getTime() - at < FRESH_MS && at >= dayStart(now)) return false

  await db.transaction(async (tx) => {
    const orders = await tx.select({ id: t.orders.id, placedAt: t.orders.placedAt }).from(t.orders).where(eq(t.orders.source, 'seed')).orderBy(desc(t.orders.number))
    if (orders.length) {
      const moves = JSON.stringify(orders.map((o, rank) => ({ id: o.id, s: (sampleOrderTime(rank, now).getTime() - o.placedAt.getTime()) / 1000 })))
      const v = sql`json_to_recordset(${moves}::json) as v(id uuid, s float8)`
      const moved = (column: string) => sql`least(${sql.raw(column)} + make_interval(secs => v.s), ${now.toISOString()}::timestamptz)`
      await tx.execute(sql`update store.orders o set placed_at = ${moved('o.placed_at')}, created_at = ${moved('o.created_at')},
        confirmed_at = ${moved('o.confirmed_at')}, shipped_at = ${moved('o.shipped_at')}, delivered_at = ${moved('o.delivered_at')}, cancelled_at = ${moved('o.cancelled_at')}
        from ${v} where o.id = v.id`)
      await tx.execute(sql`update store.order_events x set created_at = ${moved('x.created_at')} from ${v} where x.order_id = v.id`)
      // The seed wrote every stock move at one moment; each belongs to its order's own time.
      await tx.execute(sql`update store.inventory_transactions x set created_at = case when x.reason = 'order_cancelled' then coalesce(o.cancelled_at, o.placed_at) else o.placed_at end
        from store.orders o where x.order_id = o.id and o.source = 'seed'`)
      await tx.execute(sql`update store.payments x set created_at = ${moved('x.created_at')}, paid_at = ${moved('x.paid_at')} from ${v} where x.order_id = v.id`)
    }

    // The sample chats keep their distances; the newest was three hours ago.
    const [newest] = await tx.select({ at: t.chatConversations.lastMessageAt }).from(t.chatConversations).where(eq(t.chatConversations.channel, 'sample')).orderBy(desc(t.chatConversations.lastMessageAt)).limit(1)
    if (newest) {
      const by = sql`make_interval(secs => ${(now.getTime() - 3 * 3_600_000 - newest.at.getTime()) / 1000}::float8)`
      const samples = sql`(select id from store.chat_conversations where channel = 'sample')`
      await tx.execute(sql`update store.chat_messages set created_at = created_at + ${by} where conversation_id in ${samples}`)
      await tx.execute(sql`update store.chat_handovers set created_at = created_at + ${by}, resolved_at = resolved_at + ${by} where conversation_id in ${samples}`)
      await tx.execute(sql`update store.chat_conversations set created_at = created_at + ${by}, last_message_at = last_message_at + ${by},
        handoff_at = handoff_at + ${by}, last_human_at = last_human_at + ${by}, bot_released_at = bot_released_at + ${by} where channel = 'sample'`)
    }
    const value = { at: now.toISOString() }
    await tx.insert(t.settings).values({ key: KEY, value }).onConflictDoUpdate({ target: t.settings.key, set: { value } })
  })
  return true
}
