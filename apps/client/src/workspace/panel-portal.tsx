import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { SerializedDockview } from "dockview-react";
import { PanelView, type WorkspaceTab } from "../workspace-panel.tsx";

// PR creation lives in CI. Terminals keep their own mount, focus and size
// handling in each layout.
function retainsEditor(tab: WorkspaceTab) {
  return tab.kind === "files" || tab.kind === "file" || tab.kind === "ci";
}

type Slot = { element: HTMLDivElement; visible: boolean };
type RegisterSlot = (id: string, slot: Slot) => () => void;
const PanelSlots = createContext<RegisterSlot | null>(null);

export function PanelSlot(props: ComponentProps<typeof PanelView>) {
  const register = useContext(PanelSlots);
  const { panelId, visible } = props;
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (element) return register?.(panelId, { element, visible });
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
  ...props
}: Omit<ComponentProps<typeof PanelView>, "visible"> & { slot?: Slot }) {
  const [container] = useState(() => document.createElement("div"));
  const [mounted, setMounted] = useState(false);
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
      {tabs
        .filter(retainsEditor)
        .flatMap((tab) =>
          (byTab.get(tab.id) ?? [tab.id]).map((panelId, index) => (
            <PanelPortal
              key={panelId}
              tab={tab}
              panelId={panelId}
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
