import 'server-only'
import { and, eq } from 'drizzle-orm'
import { audit } from '@/server/audit'
import { db } from '@/server/db'
import * as t from '@/server/db/schema'
import { clientIp, userAgent } from '@/server/request'
import { hashIp } from '@/server/security/crypto'
import { enforceRateLimit, LIMITS } from '@/server/security/rate-limit'
import { refreshSampleDates } from '@/server/services/sample-dates'
import { ensureVisitorKey, readVisitorKey } from '@/server/visitor'
import { getActor } from './current'
import { createSession, DEMO_SESSION_HOURS } from './session'

const DEMO_EMAIL = 'demo@manan.example'

/**
 * Lets this browser into the public demo admin: a short, restricted session scoped to its own
 * orders. Staff who are signed in, and a visitor whose demo session still runs, keep the session
 * they have. Route Handlers and Server Actions only (it sets cookies).
 */
export async function enterDemo(): Promise<void> {
  // Old dates are ugly, not a reason to keep someone out.
  await refreshSampleDates(db).catch((err) => console.error('[sample-dates]', err))
  const actor = await getActor()
  if (actor && (actor.role !== 'demo' || actor.visitorKey === (await readVisitorKey()))) return
  await enforceRateLimit(db, LIMITS.demoLogin, hashIp(await clientIp()) ?? 'anonymous')
  const visitorKey = await ensureVisitorKey()
  const [demo] = await db
    .select({ id: t.users.id })
    .from(t.users)
    .where(and(eq(t.users.email, DEMO_EMAIL), eq(t.users.role, 'demo'), eq(t.users.isActive, true)))
    .limit(1)
  if (!demo) throw new Error('The demo user is missing: run the seed')
  await createSession(demo.id, { userAgent: await userAgent(), visitorKey, hours: DEMO_SESSION_HOURS })
  await audit(db, null, 'demo.entered', { type: 'user', id: demo.id })
}
