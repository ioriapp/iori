import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { SerializedDockview } from "dockview-react";
import {
  focusAfterDockLayout,
  PanelView,
  type WorkspaceTab,
} from "../workspace-panel.tsx";

// PR creation lives in CI. Terminals keep their own mount, focus and size
// handling in each layout.
function retainsEditor(tab: WorkspaceTab) {
  return tab.kind === "files" || tab.kind === "file" || tab.kind === "ci";
}

type Slot = {
  element: HTMLDivElement;
  visible: boolean;
  signal: AbortSignal;
};
type RegisterSlot = (id: string, slot: Slot) => () => void;
const PanelSlots = createContext<RegisterSlot | null>(null);

const fileScroller =
  '[data-iori-view="file-editor"] .cm-scroller, [data-iori-scroll="file-text"], [data-iori-scroll="file-markdown"]';

// Dockview's overlay starts with visibility:hidden even when its contents
// already have client rects.
function visibleInSlot(target: HTMLElement) {
  return (
    target.getClientRects().length > 0 &&
    getComputedStyle(target).visibility === "visible"
  );
}

function useFileScroll(container: HTMLElement, slot?: Slot) {
  // Dockview can remove the old slot before React runs its cleanup. Track
  // the live offsets by DOM identity so a different file never inherits them.
  const positions = useRef(new WeakMap<HTMLElement, ScrollToOptions>());
  useLayoutEffect(() => {
    if (!slot?.visible) return;
    const saved = positions.current;
    const remember = (target: HTMLElement) => {
      if (target.clientHeight && visibleInSlot(target)) {
        saved.set(target, { top: target.scrollTop, left: target.scrollLeft });
      }
    };
    const onScroll = ({ target }: Event) => {
      if (target instanceof HTMLElement && target.matches(fileScroller))
        remember(target);
    };
    container.addEventListener("scroll", onScroll, {
      capture: true,
      signal: slot.signal,
    });
    // Include any movement whose scroll event hasn't fired yet.
    slot.signal.addEventListener("abort", () => {
      const target = slot.element.querySelector<HTMLElement>(fileScroller);
      if (target) remember(target);
    });
    const target = container.querySelector<HTMLElement>(fileScroller);
    const position = target && saved.get(target);
    if (!target || !position || (!position.top && !position.left)) return;
    // A jump or a scroll after reattachment takes precedence.
    const restore = () => {
      if (
        !slot.signal.aborted &&
        container.contains(target) &&
        saved.get(target) === position &&
        !target.scrollTop &&
        !target.scrollLeft
      ) {
        target.scrollTo(position);
      }
    };
    if (visibleInSlot(target)) restore();
    else
      return focusAfterDockLayout(target, () => {
        if (visibleInSlot(target)) restore();
      });
  }, [container, slot]);
}

export function PanelSlot(props: ComponentProps<typeof PanelView>) {
  const register = useContext(PanelSlots);
  const { panelId, visible } = props;
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !register) return;
      const controller = new AbortController();
      const unregister = register(panelId, {
        element,
        visible,
        signal: controller.signal,
      });
      return () => {
        // Chromium can fire focusout while the old slot is still connected.
        controller.abort();
        unregister();
      };
    },
    [register, panelId, visible],
  );
  return register && retainsEditor(props.tab) ? (
    <div className="contents" ref={attach} />
  ) : (
    <PanelView {...props} />
  );
}

function PanelPortal({
  slot,
  switchingLayout,
  ...props
}: Omit<ComponentProps<typeof PanelView>, "visible"> & {
  slot?: Slot;
  switchingLayout: boolean;
}) {
  const [container] = useState(() => document.createElement("div"));
  const [mounted, setMounted] = useState(false);
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!slot?.visible) return;
    const focusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) focused.current = event.target;
    };
    const focusOut = ({ relatedTarget }: FocusEvent) => {
      if (
        container.isConnected &&
        !(relatedTarget instanceof Node && container.contains(relatedTarget))
      ) {
        focused.current = null;
      }
    };
    container.addEventListener("focusin", focusIn, { signal: slot.signal });
    container.addEventListener("focusout", focusOut, { signal: slot.signal });
    return () => {
      container.removeEventListener("focusin", focusIn);
      container.removeEventListener("focusout", focusOut);
    };
  }, [container, slot]);

  const element = slot?.element;
  useLayoutEffect(() => {
    if (!element) return;
    container.className = "contents";
    element.appendChild(container);
    // Measure the editor in its slot on first mount. Losing the slot during
    // a layout switch only detaches the DOM, never the editor.
    setMounted(true);
    return () => container.remove();
  }, [element, container]);
  useFileScroll(container, props.tab.kind === "ci" ? undefined : slot);
  useLayoutEffect(() => {
    const target = focused.current;
    if (!target || !mounted || switchingLayout) return;
    if (!slot?.visible) {
      focused.current = null;
      return;
    }
    if (document.activeElement === target) return;
    const canRestore = () =>
      (!document.activeElement || document.activeElement === document.body) &&
      target.isConnected &&
      container.contains(target) &&
      !target.matches(":disabled");
    if (!canRestore()) {
      focused.current = null;
      return;
    }
    if (visibleInSlot(target)) {
      target.focus({ preventScroll: true });
      return;
    }
    return focusAfterDockLayout(target, (takeFocus) => {
      if (focused.current !== target || document.activeElement === target)
        return;
      focused.current = null;
      if (takeFocus && canRestore() && visibleInSlot(target))
        target.focus({ preventScroll: true });
    });
  }, [container, mounted, slot, switchingLayout]);
  return mounted
    ? createPortal(
        <PanelView {...props} visible={slot?.visible ?? false} />,
        container,
      )
    : null;
}

export function RetainedPanels({
  tabs,
  panels,
  children,
  renderPanel,
  t,
}: Pick<ComponentProps<typeof PanelView>, "renderPanel" | "t"> & {
  tabs: WorkspaceTab[];
  panels?: SerializedDockview["panels"];
  children: ReactNode;
}) {
  const [slots, setSlots] = useState(() => new Map<string, Slot>());
  const register = useCallback<RegisterSlot>((id, slot) => {
    setSlots((current) => new Map(current).set(id, slot));
    return () =>
      setSlots((current) => {
        if (current.get(id) !== slot) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      });
  }, []);

  // Only the first panel is shown on mobile. The other split editors stay
  // alive until the corresponding dock panel or the entire tab is closed.
  const byTab = new Map<string, string[]>();
  for (const panel of Object.values(panels ?? {})) {
    const id = panel?.params?.tabId;
    if (typeof id !== "string") continue;
    const ids = byTab.get(id) ?? [];
    if (panel.id === id) ids.unshift(id);
    else ids.push(panel.id);
    byTab.set(id, ids);
  }
  return (
    <PanelSlots.Provider value={register}>
      {children}
      {tabs.filter(retainsEditor).flatMap((tab) =>
        (byTab.get(tab.id) ?? [tab.id]).map((panelId, index) => (
          <PanelPortal
            key={panelId}
            tab={tab}
            panelId={panelId}
            // Dockview registers its panels after the mobile slots unmount.
            // Tab switches retain slots and change their visibility.
            switchingLayout={slots.size === 0}
            slot={
              slots.get(panelId) ??
              (index === 0 ? slots.get(`mobile:${tab.id}`) : undefined)
            }
            renderPanel={renderPanel}
            t={t}
          />
        )),
      )}
    </PanelSlots.Provider>
  );
}
