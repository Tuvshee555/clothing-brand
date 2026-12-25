// How the storefront's shopping assistant opens (browser helpers, no React).

/** Window event that opens the assistant panel. */
export const ASSISTANT_OPEN_EVENT = 'store:assistant-open'

export function openAssistant() {
  window.dispatchEvent(new Event(ASSISTANT_OPEN_EVENT))
}

/** `?chat=1` in any address opens the page with the assistant already open: the link we send out. */
export const CHAT_PARAM = 'chat'
