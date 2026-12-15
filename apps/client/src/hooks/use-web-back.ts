import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { native } from "../native.ts";

export const OPEN_RADIX_LAYER_SELECTOR = [
  '[data-state="open"][role="dialog"]',
  '[data-state="open"][role="alertdialog"]',
  '[data-state="open"][role="menu"]',
  '[data-state="open"][role="listbox"]',
].join(", ");

export const WebBackDepth = createContext<Dispatch<
  SetStateAction<number>
> | null>(null);

export function useWebBackDepth(depth: number) {
  const update = useContext(WebBackDepth);
  useLayoutEffect(() => {
    if (!update || !depth) return;
    update((current) => current + depth);
    return () => update((current) => current - depth);
  }, [depth, update]);
}

function historyDepth(): number {
  return history.state?.ioriMobileDepth ?? 0;
}

// Represent the actual levels before Back is pressed. Repeatedly pushing a
// replacement entry inside popstate makes Chrome skip the page on the next Back.
export function useWebBack(
  isMobile: boolean,
  restoring: boolean,
  invitation: boolean,
  back: RefObject<() => boolean>,
) {
  const [screens, setScreens] = useState(0);
  const removing = useRef(false);
  const depth = useRef(0);
  useLayoutEffect(() => {
    if (!native.isWebRuntime) return;
    depth.current = historyDepth();
    if (!isMobile && !depth.current && !removing.current) return;

    const observer = new MutationObserver(sync);
    function sync() {
      // Radix portals are mounted on body. Observe only the portals and the
      // open layers, so Terminal output never causes a history update.
      observer.disconnect();
      const layers = document.querySelectorAll(OPEN_RADIX_LAYER_SELECTOR);
      if (isMobile) {
        observer.observe(document.body, { childList: true });
        for (const layer of layers)
          observer.observe(layer, { attributeFilter: ["data-state"] });
      }
      if (removing.current) return;
      // A reloading workspace already owns an entry. Its drawer and dialogs
      // must still respond to Back while the Host is reconnecting.
      const next = isMobile
        ? Math.max(screens, Number(restoring)) +
          Number(invitation) +
          layers.length
        : 0;
      if (next < depth.current) {
        // The UI already closed these levels. Do not handle the corresponding
        // popstate as another request to leave the current screen.
        removing.current = true;
        if (next === depth.current - 1) history.back();
        else history.go(next - depth.current);
      } else {
        while (depth.current < next) {
          history.pushState({ ioriMobileDepth: depth.current + 1 }, "");
          depth.current++;
        }
      }
    }
    const popped = () => {
      const previous = depth.current;
      depth.current = historyDepth();
      if (removing.current) {
        removing.current = false;
        sync();
      } else if (isMobile && depth.current < previous) {
        back.current();
      }
    };
    window.addEventListener("popstate", popped);
    sync();
    return () => {
      observer.disconnect();
      window.removeEventListener("popstate", popped);
    };
  }, [isMobile, restoring, invitation, screens, back]);

  return native.isWebRuntime && isMobile ? setScreens : null;
}
