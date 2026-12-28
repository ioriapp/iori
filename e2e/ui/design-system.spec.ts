import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { test, expect, openFolder } from "./fixtures/test.ts";
import { selectionStyle } from "./fixtures/browser.ts";
import { repository } from "./support/reading.ts";

test(
  "一覧のリポジトリ・worktree・通常フォルダーの開閉ボタンが常に右端で揃う",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const plain = `${app.folder}-notes`;
    await mkdir(plain);
    await repository(app.folder);
    for (const path of [app.folder, plain]) {
      await app.request("folders.open", { path });
      await app.request("terminal.create", { cwd: path, shell: "bash" });
    }
    await page.setViewportSize(
      isMobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    );
    await app.open(page);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const centerX = async (name: string) => {
      const toggle = button(name);
      await expect(toggle).toHaveCSS("opacity", "1");
      const { x, width } = (await toggle.boundingBox())!;
      return x + width / 2;
    };
    const repo = basename(app.folder);
    const column = await centerX(`Collapse ${repo}`);
    for (const name of ["main", basename(plain), repo]) {
      expect(await centerX(`Collapse ${name}`)).toBe(column);
      await button(`Collapse ${name}`).click();
      expect(await centerX(`Expand ${name}`)).toBe(column);
    }
  },
);

async function selectionReference(nav: Locator, active: Locator) {
  const style = await selectionStyle(active);
  const bounds = await nav.boundingBox();
  const left = (await active.boundingBox())!.x;
  return async (list: Locator, row: Locator) => {
    await expect(row).toHaveAttribute("aria-current", "page");
    expect(await list.boundingBox()).toEqual(bounds);
    expect((await row.boundingBox())!.x).toBe(left);
    await expect(row).toHaveCSS("border-top-left-radius", style.top);
    await expect(row).toHaveCSS("border-bottom-left-radius", style.bottom);
    await expect(row).toHaveCSS("width", style.width, { pseudo: "before" });
    await expect(row).toHaveCSS("left", style.left, { pseudo: "before" });
    await expect(row).toHaveCSS("background-color", style.color, {
      pseudo: "before",
    });
  };
}

async function checkTouchRows(nav: Locator) {
  await expect(nav).toBeVisible();
  let bottom = (await nav.boundingBox())!.y;
  for (const row of await nav.getByRole("button").all()) {
    await expect(row).toBeVisible();
    const box = (await row.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(bottom);
    bottom = box.y + box.height;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(
      nav.page().viewportSize()!.width,
    );
  }
  await expect(nav).toHaveJSProperty(
    "scrollWidth",
    Math.round((await nav.boundingBox())!.width),
  );
}

async function checkCatalog(
  page: Page,
  checkNav: (nav: Locator) => Promise<void>,
) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (event) => {
    if (event.type() === "error") errors.push(event.text());
  });
  await page.goto(
    new URL("/src/catalog/index.html", process.env.IORI_UI_WEB_URL).href,
  );
  const nav = page.getByRole("navigation", { name: "NavList" });
  const first = page.getByRole("region", { name: "Button", exact: true });
  const second = page.getByRole("region", { name: "FieldRow" });
  const badge = page.getByRole("region", { name: "Badge", exact: true });
  await expect(first).toHaveCSS("border-top-width", /^0(?:px)?$/);
  for (const chapter of [badge, second]) {
    await expect(chapter).not.toHaveCSS("border-top-width", /^0(?:px)?$/);
  }
  for (const chapter of [first, badge, second]) {
    await expect(chapter.locator(".section-body")).toHaveCSS(
      "border-top-width",
      /^0(?:px)?$/,
    );
  }
  for (const theme of ["ダーク", "ライト"]) {
    await page.getByRole("button", { name: theme, exact: true }).click();
    await expect(page.locator("html")).toHaveClass(
      theme === "ダーク" ? "dark" : "",
    );
    await checkNav(nav);
  }
  expect(errors).toEqual([]);
}

async function checkMobile(page: Page, nav: Locator) {
  await checkTouchRows(nav);
  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    page.viewportSize()!.width,
  );
}
async function settingsNav(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings" });
  const display = nav.getByRole("button", { name: "Display", exact: true });
  await expect(display).toBeVisible();
  return { nav, display };
}

test(
  "PCの部品カタログで選択行と章の境界を両方の配色で表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page }) => {
    await checkCatalog(page, async (nav) => {
      const general = nav.getByRole("button", { name: "一般" });
      const display = nav.getByRole("button", { name: "表示" });
      await expect(general).toHaveAttribute("aria-current", "page");
      const checkSelection = await selectionReference(nav, general);
      await display.click();
      await checkSelection(nav, display);
      await general.click();
    });
    await page.getByRole("button", { name: "モバイル", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-iori-mobile",
      "true",
    );
  },
);

test(
  "各設定タブの選択表示と幅がこのデバイスと一致する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const url = new URL(app.url).searchParams.get("iori-bridge")!;
    await page.routeWebSocket(url, (socket) => {
      const bridge = socket.connectToServer();
      socket.onMessage((message) => {
        const { id, command } = JSON.parse(String(message)) as {
          id: number;
          command: string;
        };
        if (command === "native_web_setup_targets_list") {
          const result = ["primary", "backup"].map((name) => ({
            id: name,
            kind: "ssh",
            sshDestination: name,
          }));
          socket.send(JSON.stringify({ id, result }));
        } else if (command === "native_web_setup_status") {
          socket.send(JSON.stringify({ id, result: { installed: false } }));
        } else bridge.send(message);
      });
    });
    await app.open(page);
    await openFolder(page, app);
    const { nav, display } = await settingsNav(page);
    await display.click();
    await expect(display).toHaveAttribute("aria-current", "page");
    const checkSelection = await selectionReference(nav, display);
    await page.getByRole("tab", { name: "Host", exact: true }).click();
    await checkSelection(nav, nav.getByRole("button", { name: app.hostName }));
    await page.getByRole("tab", { name: "Workspace", exact: true }).click();
    const workspace = nav.getByRole("button", { name: /project/ });
    await checkSelection(nav, workspace);
    await page.getByRole("tab", { name: "Mobile and WebUI" }).click();
    const locations = page.getByRole("navigation", {
      name: "Mobile and WebUI",
    });
    const primary = locations.getByRole("button", { name: "primary" });
    await checkSelection(locations, primary);
  },
);

test.describe("モバイル幅の操作", { tag: ["@phone", "@web-only"] }, () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("両方の配色でカタログの選択行をタップでき、横にはみ出さない", async ({
    page,
  }) => {
    await checkCatalog(page, (nav) => checkMobile(page, nav));
    const button = page.getByRole("button", { name: "outline", exact: true });
    const height = (await button.boundingBox())!.height;
    const fields = page.getByRole("region", { name: "FieldRow" });
    for (const field of [
      fields.getByRole("textbox", { name: "Input" }),
      fields.getByRole("combobox", { name: "Select", exact: true }),
      fields.getByRole("combobox", { name: "NativeSelect" }),
    ]) {
      await expect(field).toBeVisible();
      expect((await field.boundingBox())!.height).toBe(height);
    }
    await page.getByRole("button", { name: "PC", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-iori-mobile",
      "false",
    );
  });

  test("設定の選択行をタップして一覧に戻れる", async ({
    page,
    registeredApp: app,
  }) => {
    await app.open(page);
    const { nav, display } = await settingsNav(page);
    await checkMobile(page, nav);
    await display.tap();
    await expect(nav).toBeHidden();
    const size = page.getByRole("group", { name: "Text size", exact: true });
    const theme = page.getByRole("combobox", { name: "Theme" });
    await expect(size).toBeVisible();
    expect((await size.boundingBox())!.height).toBe(
      (await theme.boundingBox())!.height,
    );
    await page.getByRole("button", { name: "Back to the settings list" }).tap();
    await expect(display).toBeVisible();
    await page.getByRole("tab", { name: "Host", exact: true }).tap();
    const add = nav.getByRole("button", { name: "Add Host" });
    await expect(add).toBeVisible();
    await add.tap();
    await expect(
      page.getByRole("dialog", { name: "Connect to a Host" }),
    ).toBeVisible();
  });
});

test(
  "設定の詳細を保ってHostとワークスペースを先頭から表示し、更新確認で背景を動かさない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost({ updates: true });
    await app.registerHost(second);
    await app.request("folders.open", { path: app.folder });
    await second.request("folders.open", { path: second.folder });
    await app.open(page);
    const mark = page.getByRole("img", { name: "Update available" });
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    const gear = page
      .getByRole("button", { name: "Host settings" })
      .filter({ has: mark });
    async function offset(button: Locator) {
      await expect(button.locator(mark)).toBeVisible();
      const box = (await button.locator("svg").boundingBox())!;
      const dot = (await button.locator(mark).boundingBox())!;
      return {
        top: dot.y - box.y,
        right: box.x + box.width - dot.x - dot.width,
      };
    }
    expect(await offset(settings)).toEqual(await offset(gear));
    const { nav } = await settingsNav(page);
    const body = page.locator(".page-body:has(> [data-chapter])");
    const scroll = body.locator("..");
    await page.getByRole("tab", { name: "Workspace", exact: true }).click();
    const rows = nav.getByRole("button", { name: /project/ });
    await expect(rows).toHaveCount(2);
    await expect(
      page.getByRole("heading", { name: "Commands", exact: true }),
    ).toBeVisible();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
    await page
      .getByRole("button", { name: "Add pattern" })
      .scrollIntoViewIfNeeded();
    await nav.locator("button[title]:not([aria-current])").click();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
    await page.getByRole("tab", { name: /^Host/ }).click();
    await nav.locator(`[data-iori-host-key="${app.hostKey}"]`).click();
    const previous = await body.elementHandle();
    await page
      .getByRole("heading", { name: "Version", exact: true })
      .scrollIntoViewIfNeeded();
    await nav.getByRole("button").filter({ has: mark }).click();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
    expect(await previous.boundingBox()).not.toBeNull();
    const empty = page.getByText("No sites yet.");
    await expect(empty).toHaveCSS("text-align", "left");
    const update = page.getByRole("button", { name: "Update", exact: true });
    const version = page.getByRole("button", {
      name: "Update iori Host",
      exact: true,
    });
    await expect(version).toBeEnabled();
    const dialog = page.getByRole("dialog", {
      name: "Update iori Host",
      exact: true,
    });
    await update.click();
    await expect(dialog).toBeVisible();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
    await page.keyboard.press("Escape");
    await expect(update).toBeFocused();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
  },
);
