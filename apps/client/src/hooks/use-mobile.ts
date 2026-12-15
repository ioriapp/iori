import { useSyncExternalStore } from "react"
import { native } from "../native.ts"

const MOBILE_BREAKPOINT = 768
const subscribers = new Set<() => void>()
let width: number
let mobile: boolean | undefined

function measure(event?: Event) {
  const { innerWidth, innerHeight } = window
  const shortScreen = native.isWebRuntime && innerHeight < 500
  if (shortScreen && innerWidth === width && !mobile) {
    // resizes-content can shrink a tablet below the breakpoint while typing.
    const input = event instanceof FocusEvent ? event.relatedTarget : document.activeElement
    if (
      input instanceof HTMLElement &&
      (input.isContentEditable ||
        input.matches("textarea, input:not([type=checkbox],[type=radio],[type=button])"))
    ) return
  }
  width = innerWidth
  const next = width < MOBILE_BREAKPOINT || shortScreen
  if (next === mobile) return
  mobile = next
  for (const listener of subscribers) listener()
}

function subscribe(listener: () => void) {
  if (!subscribers.size) {
    window.addEventListener("resize", measure)
    if (native.isWebRuntime) {
      window.addEventListener("pageshow", measure)
      document.addEventListener("focusout", measure)
    }
    measure()
  }
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
    if (subscribers.size) return
    window.removeEventListener("resize", measure)
    window.removeEventListener("pageshow", measure)
    document.removeEventListener("focusout", measure)
  }
}

function snapshot() {
  if (mobile === undefined) measure()
  return Boolean(mobile)
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, snapshot)
}
