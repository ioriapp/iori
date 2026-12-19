import { waitFor } from "../ui.mjs";

// Dragging a tab to an edge moves it; split buttons open a Start tab in a new pane.
export async function splitTab(screen, selector, direction) {
  const id = await screen.attribute(selector, "data-iori-tab-id");
  const group = await screen.attribute(
    selector,
    "data-iori-group-id",
    "[data-iori-group-id]",
  );
  await screen.drag(
    selector,
    `[data-iori-workspace-panel=${JSON.stringify(id)}]`,
    direction === "right" ? { x: 0.95 } : { y: 0.95 },
  );
  await waitFor(
    () =>
      screen.attribute(selector, "data-iori-group-id", "[data-iori-group-id]"),
    (value) => value && value !== group,
  );
}

// On phones the view tabs are in the workspace header.
export async function openWorkspaceView(screen, kind, groupId) {
  const mobileTab = `[data-iori-mobile-view-tab="${kind}"]`;
  if (await screen.visible(mobileTab)) return screen.click(mobileTab);
  const tab = `button[data-iori-tab-kind="${kind}"]`;
  if (
    await screen.evaluate(
      `Boolean(document.querySelector(${JSON.stringify(tab)}))`,
    )
  )
    return screen.click(tab);
  await screen.click(
    (groupId ? `[data-iori-group-id=${JSON.stringify(groupId)}] ` : "") +
      '[data-iori-action="workspace-add-tab"]',
  );
  await screen.click(`[data-iori-action="workspace-open-${kind}"]`);
}
