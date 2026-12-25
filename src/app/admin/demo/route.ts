import { redirect } from 'next/navigation'
import type { NextRequest } from 'next/server'
import { safeNextPath } from '@/server/auth/current'
import { enterDemo } from '@/server/auth/demo'

/**
 * «Админыг үзэх»: opens the demo admin at `next` with no login form, so the address can be sent
 * to anyone. Links to it are plain <a> tags: a prefetch must never open a session.
 */
export async function GET(request: NextRequest) {
  let target = safeNextPath(request.nextUrl.searchParams.get('next'), '/admin')
  try {
    await enterDemo()
  } catch (err) {
    console.error('[admin/demo]', err)
    target = '/admin/login'
  }
  redirect(target)
}
