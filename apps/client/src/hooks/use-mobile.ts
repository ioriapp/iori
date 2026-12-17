import { useSyncExternalStore } from "react"
import { native } from "../native.ts"
import { isMobileViewport, usesShortScreen } from "./mobile-viewport.ts"

const allowShortScreen = usesShortScreen(native.isWebRuntime, navigator.userAgent)
const subscribers = new Set<() => void>()
let width: number
let mobile: boolean | undefined

function measure(event?: Event) {
  const { innerWidth, innerHeight } = window
  const input = event && "relatedTarget" in event ? event.relatedTarget : document.activeElement
  const next = isMobileViewport({
    width: innerWidth,
    height: innerHeight,
    allowShortScreen,
    previousWidth: width,
    wasMobile: mobile,
    editing: allowShortScreen && input instanceof HTMLElement &&
      (input.isContentEditable ||
        input.matches("textarea, input:not([type=checkbox],[type=radio],[type=button])")),
  })
  width = innerWidth
  if (next === mobile) return
  mobile = next
  for (const listener of subscribers) listener()
}

function subscribe(listener: () => void) {
  if (!subscribers.size) {
    window.addEventListener("resize", measure)
    if (allowShortScreen) {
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
