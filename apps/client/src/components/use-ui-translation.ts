import { useSyncExternalStore } from "react";
import { translator } from "../i18n.ts";

const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;

function subscribe(listener: () => void) {
  if (typeof MutationObserver === "undefined") return () => {};
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(() => {
      for (const notify of listeners) notify();
    });
    observer.observe(document.documentElement, { attributeFilter: ["lang"] });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

// App applies the selected language to the document after rendering.
export function useUiTranslation() {
  const language = useSyncExternalStore(
    subscribe,
    () => document.documentElement.lang || navigator.language,
    () => "en",
  );
  return translator(language);
}
