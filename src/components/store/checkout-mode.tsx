'use client'

import { useLayoutEffect } from 'react'

/**
 * Marks <body> while the checkout is on screen: the site footer steps aside and the chat button
 * stands above the pay bar (globals.css). An effect, not CSS :has(), because Next keeps pages the
 * visitor left hidden in the document, and those must not count.
 */
export function CheckoutMode() {
  useLayoutEffect(() => {
    document.body.dataset.checkout = ''
    return () => {
      delete document.body.dataset.checkout
    }
  }, [])
  return null
}
