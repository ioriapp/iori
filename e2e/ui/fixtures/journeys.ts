import { expect } from "./test.ts";
import type { App, ClientPlatform } from "./test.ts";
import type { Page } from "@playwright/test";

// The development bridge can lose an outstanding write when the page reloads.
// A shortcut changes the CSS immediately and has no "Saved" indicator.
export function fontSizeSaved(
  page: Page,
  platform: ClientPlatform,
  size: number,
) {
  if (platform !== "web") return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    page.on("websocket", (socket) => {
      let requestId: number | undefined;
      socket.on("framesent", ({ payload }) => {
        if (typeof payload !== "string") return;
        const { command, id, args } = JSON.parse(payload);
        if (
          command === "native_save_client_preferences" &&
          args.preferences.changes.some(
            ({ path, value }: { path: string[]; value: unknown }) =>
              path[0] === "fontSize" && value === size,
          )
        )
          requestId = id;
      });
      socket.on("framereceived", ({ payload }) => {
        if (requestId === undefined || typeof payload !== "string") return;
        const response = JSON.parse(payload);
        if (response.id !== requestId) return;
        if (response.error) reject(new Error(response.error));
        else resolve();
      });
    });
  });
}

type Candidate = {
  id: string;
  cli: string;
  model: string;
  tools: string[];
  minimum: string;
};

export async function createTeam(
  app: App,
  options: {
    name: string;
    cli?: string;
    roles?: Array<{
      id?: string;
      name: string;
      reuse?: boolean;
      candidate?: Partial<Candidate>;
    }>;
    makeDefault?: boolean;
  },
): Promise<{ id: string }> {
  const baseCandidate: Candidate = {
    id: "scripted",
    cli: options.cli ?? app.cliId,
    model: "",
    tools: [],
    minimum: "",
  };
  const roles = (options.roles ?? [{ name: "Worker" }]).map((role) => ({
    id: role.id ?? role.name.toLowerCase(),
    name: role.name,
    when: "",
    limit: "",
    reuse: role.reuse ?? true,
    split: false,
    instruction: "",
    request: "",
    report: "",
    candidates: {
      high: [],
      medium: [{ ...baseCandidate, ...role.candidate }],
      low: [],
    },
  }));
  const { saved } = await app.request("teams.create", {
    definition: {
      name: options.name,
      description: "",
      instruction: "",
      parent: { ...baseCandidate, id: "parent" },
      roles,
    },
  });
  if (options.makeDefault ?? true) {
    await app.request("teams.settings", {
      defaultTeam: saved.id,
      limits: {},
    });
  }
  return { id: saved.id };
}

export async function sidebar(page: Page, mobile: boolean) {
  if (!mobile) return;
  const back = page.getByRole("button", { name: "Back to list", exact: true });
  const list = page.locator('[data-iori-view="mobile-list"]');
  await expect(list.or(back)).toBeVisible();
  if (await back.count()) await back.tap();
  await expect(list).toBeVisible();
}
export async function openPath(
  page: Page,
  path: string,
  hostKey: string,
  mobile = false,
) {
  await sidebar(page, mobile);
  const host = page.getByRole("listitem").filter({
    has: page.locator(`[data-iori-host-key="${hostKey}"][aria-expanded]`),
  });
  await host.getByRole("button", { name: "Add folder", exact: true }).click();
  const picker = page.locator('[data-iori-view="folder-picker"]');
  await picker.getByRole("tab", { name: "Browse", exact: true }).click();
  const input = picker.getByRole("combobox", {
    name: "Folder path",
    exact: true,
  });
  await expect(input).toHaveValue(/.+/);
  await input.fill(path);
  await picker.getByRole("button", { name: /^Add/ }).click();
  await expect(
    page.locator("[data-iori-current-worktree-path]"),
  ).toHaveAttribute("data-iori-current-worktree-path", path);
  if (mobile)
    await expect(
      page.getByRole("button", { name: "New tab", exact: true }),
    ).toBeVisible();
}
export async function launch(page: Page, name: string) {
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .locator(
      '[data-iori-view="workspace-start"], [data-iori-view="shell-picker"]',
    )
    .getByRole("button", { name, exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "New tab" })).toBeHidden();
}
export async function hostSettings(
  page: Page,
  hostKey: string,
  action: string,
) {
  await page
    .locator(
      `[data-iori-action="host-settings-open"][data-iori-host-key="${hostKey}"]`,
    )
    .click();
  if (action === "open-devices") {
    await page.getByRole("button", { name: "Contents" }).click();
    await page.getByRole("menuitem", { name: "Devices" }).click();
  }
}
