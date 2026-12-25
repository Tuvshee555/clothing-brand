'use client'

import type { ReactNode } from 'react'
import { openAssistant } from '@/lib/assistant-ui'

/** Opens the shop's assistant from anywhere on the page. */
export function OpenChatButton({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <button type="button" onClick={openAssistant} className={className}>
      {children}
    </button>
  )
}
