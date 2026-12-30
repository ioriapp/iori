import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { createTeam } from "./fixtures/journeys.ts";
import { type App, test, expect, openFolder } from "./fixtures/test.ts";
import { selectionStyle } from "./fixtures/browser.ts";
import { git, openReading, repository } from "./support/reading.ts";

test(
  "作業一覧の開閉は左、メニューは右に揃い、PCでは表示中のタブだけに背景が付く",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const plain = `${app.folder}-notes`;
    await mkdir(plain);
    await repository(app.folder);
    git(
      app.folder,
      "worktree",
      "add",
      "-b",
      "feature",
      `${app.folder}-feature`,
    );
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
    const worktree = (name: string) =>
      page
        .locator(".nav-worktree")
        .filter({ has: page.locator(`[data-iori-full-name="${name}"]`) });
    const main = worktree("main");
    const starts = async (row: Locator) => {
      const title = row.locator(".nav-worktree-titleline");
      await expect(title).toBeVisible();
      return {
        icon: (await title.locator("svg").first().boundingBox())!.x,
        name: (await title.locator(".nav-worktree-name").boundingBox())!.x,
      };
    };
    const initial = await starts(main);
    const feature = worktree("feature");
    expect(await starts(feature)).toEqual(initial);
    await checkWorkActions(
      page,
      main,
      feature,
      worktree(basename(plain)),
      isMobile,
    );

    const menuCenter = async (menu: Locator) => {
      await expect(menu).toBeVisible();
      const { x, width } = (await menu.boundingBox())!;
      return x + width / 2;
    };
    const column = await menuCenter(
      main.locator('[data-iori-action="terminal-menu"]'),
    );
    for (const name of ["main", basename(plain)]) {
      const row = worktree(name);
      const label = row.locator(".nav-worktree-name");
      const menu = row.locator('[data-iori-action="worktree-menu"]');
      const expanded = await starts(row);
      for (const action of ["Collapse", "Expand"]) {
        const toggle = button(`${action} ${name}`);
        await expect(toggle).toHaveCSS("opacity", "1");
        const { x, width } = (await toggle.boundingBox())!;
        expect(x + width).toBeLessThanOrEqual((await label.boundingBox())!.x);
        expect(await menuCenter(menu)).toBe(column);
        expect(x + width).toBeLessThanOrEqual((await menu.boundingBox())!.x);
        expect(await starts(row)).toEqual(expanded);
        await toggle.click();
      }
    }
    const repo = basename(app.folder);
    const name = page.locator(".nav-repository-heading [data-iori-full-name]");
    for (const action of ["Collapse", "Expand"]) {
      const toggle = button(`${action} ${repo}`);
      await expect(toggle).toHaveCSS("opacity", "1");
      const { x, width } = (await toggle.boundingBox())!;
      expect(x + width).toBeLessThanOrEqual((await name.boundingBox())!.x);
      await toggle.click();
    }
    await checkWorkSelection(page, main, isMobile);
  },
);

async function checkWorkActions(
  page: Page,
  main: Locator,
  feature: Locator,
  folder: Locator,
  isMobile: boolean,
) {
  if (!isMobile) {
    await page
      .locator(".nav-sidebar")
      .getByRole("textbox", { name: "Search" })
      .hover();
    for (const action of ["new-worktree", "repository-menu"]) {
      await expect(page.locator(`[data-iori-action="${action}"]`)).toHaveCSS(
        "opacity",
        "1",
      );
    }
  }
  for (const action of ["folder-start-cli", "worktree-menu"]) {
    await expect(folder.locator(`[data-iori-action="${action}"]`)).toHaveCSS(
      "opacity",
      "1",
    );
  }
  const rowMenu = (row: Locator, action: string) => ({
    row,
    menu: row.locator(`[data-iori-action="${action}"]`),
  });
  const menus = [
    rowMenu(main.locator(".nav-worktree-row"), "worktree-menu"),
    rowMenu(feature.locator(".nav-worktree-row"), "worktree-menu"),
    rowMenu(main.locator(".nav-session-row"), "terminal-menu"),
    rowMenu(folder.locator(".nav-session-row"), "terminal-menu"),
  ];
  for (const { menu } of menus) {
    await expect(menu).toHaveCSS("opacity", isMobile ? "1" : "0");
  }
  if (isMobile) return;
  for (const { row, menu } of menus) {
    await row.hover();
    await expect(menu).toHaveCSS("opacity", "1");
  }
}

async function checkWorkSelection(
  page: Page,
  main: Locator,
  isMobile: boolean,
) {
  if (isMobile) return;
  const session = main.locator("[data-iori-terminal-row]");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await session.click();
  await page
    .locator(".nav-sidebar")
    .getByRole("textbox", { name: "Search" })
    .hover();
  const parent = main.locator(".nav-worktree-row");
  const tab = main.locator(".nav-session-row");
  const current = page.locator('.nav-sidebar [aria-current="page"]');
  const transparent = "rgba(0, 0, 0, 0)";
  const parentLine = async () => {
    await expect(current).toHaveCount(1);
    await expect(parent).toHaveCSS("background-color", transparent);
    await expect(parent).not.toHaveCSS("background-color", transparent, {
      pseudo: "before",
    });
    await expect(parent).not.toHaveCSS("width", /^(auto|0px)$/, {
      pseudo: "before",
    });
  };
  await expect(session).toHaveAttribute("aria-current", "page");
  await parentLine();
  await expect(tab).not.toHaveCSS("background-color", transparent);
  await expect(tab).toHaveCSS("content", "none", { pseudo: "before" });
  await expect(session).toHaveCSS("content", "none", { pseudo: "before" });
  const { x, width } = (await parent.boundingBox())!;
  expect(await tab.boundingBox()).toMatchObject({ x, width });
  await button("Collapse main").click();
  await expect(main.locator(".nav-worktree-button")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await button("Expand main").click();
  await expect(session).toHaveAttribute("aria-current", "page");
  await page.getByRole("tab", { name: "Files", exact: true }).click();
  await expect(main.locator(".nav-worktree-button")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await parentLine();
  await expect(tab).toHaveCSS("background-color", transparent);
}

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

async function checkButtonHeight(button: Locator) {
  await expect(button).toBeVisible();
  expect((await button.boundingBox())!.height).toBeLessThanOrEqual(32);
}

async function openSidebarRows(page: Page, app: App) {
  await repository(app.folder);
  await app.request("folders.open", { path: app.folder });
  await app.request("terminal.create", { cwd: app.folder, shell: "bash" });
  const team = await createTeam(app, { name: "Release team" });
  const { terminal } = await app.request("team.launch", {
    cwd: app.folder,
    teamId: team.id,
  });
  await app.input(
    terminal.id,
    JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) + "\r",
  );
  await app.open(page);
}

async function sidebarColumns(page: Page) {
  const sidebar = page.locator(".nav-sidebar");
  const position = async (element: Locator) => {
    await expect(element).toBeVisible();
    return (await element.boundingBox())!;
  };
  const elapsed = await position(sidebar.locator("time"));
  const menus = sidebar.getByRole("button", { name: /^Terminal actions / });
  await expect(menus).toHaveCount(2);
  const menuX = async (button: Locator) => {
    const { x, width } = await position(button);
    return x + width / 2;
  };
  return {
    repo: (
      await position(
        sidebar.locator(".nav-repository-heading [data-iori-full-name]"),
      )
    ).x,
    worktree: (await position(sidebar.locator(".nav-worktree-name"))).x,
    elapsedRight: elapsed.x + elapsed.width,
    worktreeMenu: await menuX(
      sidebar.locator('[data-iori-action="worktree-menu"]'),
    ),
    terminalMenus: [await menuX(menus.first()), await menuX(menus.last())],
  };
}

test(
  "PCで行の高さを変えても名前・経過時間・メニューの列が動かず、小でもBoardとBashの高さが揃う",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await openSidebarRows(page, app);
    const initial = await sidebarColumns(page);
    const sidebar = page.locator(".nav-sidebar");
    const board = sidebar.getByRole("button", { name: /^Board/ });
    const shell = sidebar
      .locator(".nav-session-row")
      .filter({ hasText: "Bash" });
    const selectHeight = async (name: string) => {
      const { display } = await settingsNav(page);
      await display.click();
      const height = page.getByRole("combobox", { name: "Row height" });
      await height.click();
      await page.getByRole("option", { name, exact: true }).click();
      await expect(height).toHaveText(name);
      await page.locator('[data-iori-action="settings-close"]').click();
      expect(await sidebarColumns(page)).toEqual(initial);
    };
    await selectHeight("Small");
    await expect(board).toBeVisible();
    await expect(shell).toBeVisible();
    expect((await board.boundingBox())!.height).toBe(
      (await shell.boundingBox())!.height,
    );
    await selectHeight("Large");
    await selectHeight("Medium");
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

  test("行の高さを変更し、タブレットの全画面と分割表示を往復しても一覧とFilesの行高が揃う", async ({
    page,
    registeredApp: app,
  }) => {
    await app.files({ "notes.txt": "Notes" });
    await openSidebarRows(page, app);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const rowHeight = page.getByRole("combobox", { name: "Row height" });
    const starts = await sidebarColumns(page);
    const file = page.getByRole("treeitem", { name: "notes.txt", exact: true });
    const probe = page.locator(
      '[data-iori-view="files"] div.invisible[aria-hidden="true"]',
    );
    const selectHeight = async (
      name: string,
      height: number,
      previous: string,
    ) => {
      const { display } = await settingsNav(page);
      await display.tap();
      await expect(rowHeight).toHaveText(previous);
      await rowHeight.tap();
      await page.getByRole("option", { name, exact: true }).tap();
      await expect(rowHeight).toHaveText(name);
      await button("Back to the settings list").tap();
      await expect(display).toHaveCSS("height", height + "px");
      await page.locator('[data-iori-action="settings-close"]').tap();
      expect(await sidebarColumns(page)).toEqual(starts);
    };
    const checkFiles = async (height: number) => {
      await button("main").tap();
      await page
        .getByRole("navigation", { name: "Workspace" })
        .getByRole("button", { name: "Files", exact: true })
        .tap();
      for (const width of [390, 1024, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(page.locator("html")).toHaveAttribute(
          "data-iori-mobile",
          String(width === 390),
        );
        await expect(file).toBeVisible();
        await expect(probe).toHaveCSS("height", height + "px");
        await expect(file).toHaveCSS("height", height + "px");
      }
      await button("Back to list").tap();
    };

    await selectHeight("Small", 36, "Medium");
    await button("Add folder").tap();
    const picker = page.locator('[data-iori-view="folder-picker"]');
    await picker.getByRole("tab", { name: "Browse", exact: true }).tap();
    const footer = picker.locator('[data-slot="dialog-footer"]');
    for (const action of ["Add", "Cancel"]) {
      const control = footer.getByRole("button", {
        name: action,
        exact: true,
      });
      await checkButtonHeight(control);
      await expect(control).toHaveCSS("height", "44px", {
        pseudo: "after",
      });
    }
    await button("Cancel").tap();
    await checkFiles(36);
    await selectHeight("Medium", 40, "Small");
    await checkFiles(40);
    await selectHeight("Large", 44, "Medium");
    await checkFiles(44);
  });

  test("幅320pxでもFilesの編集時にパスが読める", async ({
    page,
    registeredApp: app,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const name = "release-notes-for-android.txt";
    await app.files({ [name]: "Notes" });
    await openReading(page, app, true, "files");
    await page.getByRole("treeitem", { name, exact: true }).tap();
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    await expect(
      page.locator('[data-iori-view="file-editor"]'),
    ).toHaveAttribute("data-iori-editing", "true");
    const path = page.getByRole("navigation", { name: "Path", exact: true });
    const filename = path.locator(`[data-iori-full-name="${name}"]`);
    await expect(filename).toBeVisible();
    expect((await filename.boundingBox())!.width).toBeGreaterThan(0);
    await checkButtonHeight(
      page.locator('[data-iori-action="file-toggle-edit"]'),
    );
  });

  test("幅320pxでもCIの結果名が読める", async ({
    page,
    registeredApp: app,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const forge = await app.host.forge();
    await app.request("folders.open", { path: forge.repository });
    await app.open(page);
    await page.getByRole("button", { name: "CI failed", exact: true }).tap();
    const name = page
      .locator('[data-iori-action="ci-select-job"]')
      .getByText("build", { exact: true });
    await expect(name).toBeVisible();
    expect((await name.boundingBox())!.width).toBeGreaterThan(0);
  });

  test("長いCIジョブ名の末尾を一覧で区別でき、詳細で全文を読める", async ({
    page,
    registeredApp: app,
  }) => {
    const jobNames = [3, 4].map(
      (shard) =>
        `integration / windows-latest / node-24 / shard ${shard} of 12`,
    );
    const forge = await app.host.forge({ jobNames });
    await app.request("folders.open", { path: forge.repository });
    await app.open(page);
    await page.getByRole("button", { name: "CI failed", exact: true }).tap();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      const jobs = page.locator('[data-iori-action="ci-select-job"]');
      await expect(jobs).toHaveText([
        new RegExp(`^${jobNames[0]!.replaceAll("/", "\\/")}`),
        new RegExp(`^${jobNames[1]!.replaceAll("/", "\\/")}`),
      ]);
      await jobs.last().tap();
      const title = page
        .locator('[data-iori-part="ci-detail-header"]')
        .getByText(jobNames[1]!, { exact: true });
      await expect(title).toBeVisible();
      await expect(title).toHaveCSS("white-space", "normal");
      await page.getByRole("button", { name: "Back to CI" }).tap();
    }
  });

  test("Markdownの整形表示とソース表示を同じ位置で切り替えられる", async ({
    page,
    registeredApp: app,
  }) => {
    const name = "release-notes-for-android.md";
    await app.files({ [name]: "# Notes" });
    await openReading(page, app, true, "files");
    await page.getByRole("treeitem", { name, exact: true }).tap();
    const source = page.getByRole("button", {
      name: "Show source",
      exact: true,
    });
    const rendered = page.getByRole("button", {
      name: "Show rendered",
      exact: true,
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(source).toBeEnabled();
      const initial = (await source.boundingBox())!;
      await source.tap();
      await expect(rendered).toBeEnabled();
      expect(await rendered.boundingBox()).toEqual(initial);
      await page.touchscreen.tap(
        initial.x + initial.width / 2,
        initial.y + initial.height / 2,
      );
      await expect(source).toBeEnabled();
    }
    await source.tap();
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    const content = page.locator('[data-iori-view="file-editor"] .cm-content');
    await content.tap();
    await app.faults.hold("files.write");
    await page.keyboard.type(" more");
    await expect(page.getByText("Saving", { exact: true })).toBeVisible();
    const path = page.getByRole("navigation", { name: "Path", exact: true });
    await expect(path.locator(`[data-iori-full-name="${name}"]`)).toBeVisible();
    await app.faults.clear();
    await expect(page.getByText("Saving", { exact: true })).toBeHidden();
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
    await checkButtonHeight(update);
    await update.click();
    await expect(dialog).toBeVisible();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
    await page.keyboard.press("Escape");
    await expect(update).toBeFocused();
    await expect(scroll).toHaveJSProperty("scrollTop", 0);
  },
);
