import { mkdir } from "node:fs/promises";
import { test, expect, openFolder } from "./fixtures/test.ts";
import { repository } from "./support/reading.ts";
import { fontSizeSaved, hostSettings } from "./fixtures/journeys.ts";

test.describe("日本語の連携設定", () => {
  test.use({ locale: "ja-JP" });

  test(
    "既存サイトのトークン欄を日本語で読み上げる",
    { tag: "@desktop" },
    async ({ page, registeredApp: app }) => {
      const { origin, token } = await app.host.forge();
      await app.request("forge.token.set", { origin, token });
      await app.open(page);
      await page.getByRole("button", { name: "設定", exact: true }).click();
      await page.getByRole("tab", { name: /^Host\b/ }).click();
      await page
        .getByRole("button", { name: "トークンを変更", exact: true })
        .click();
      await expect(
        page.locator('[data-iori-field="site-token"]'),
      ).toHaveAccessibleName("トークン");
    },
  );
});

test(
  "連携でトークンの登録と削除、無効なトークンの失敗を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    await page.getByRole("button", { name: "Add site", exact: true }).click();
    await page.getByLabel("Site URL", { exact: true }).fill(forge.origin);
    const token = page.getByLabel("Token for the site to add", { exact: true });
    await token.fill("invalid-token");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(
      page.getByText("The site did not accept this token.", { exact: true }),
    ).toBeVisible();
    await token.fill(forge.token);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const site = page.locator(`[data-iori-forge-site="${forge.origin}"]`);
    await expect(
      site.getByText("Registered as owner", { exact: true }),
    ).toBeVisible();
    await site
      .getByRole("button", { name: "Remove token", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: `Remove the token for ${forge.origin}?` })
      .getByRole("button", { name: "Remove token", exact: true })
      .click();
    await expect(site).toBeHidden();
  },
);

test(
  "文字とタブの最大化、通知の設定を保存して再読み込み後も反映する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const maximize = page.getByRole("switch", {
      name: "Double-click a tab to maximize",
    });
    await expect(maximize).toBeVisible();
    await maximize.uncheck();
    const font = page.locator('[data-iori-field="terminal-font-family"]');
    await font.fill("monospace");
    await page.locator('[data-iori-action="save-terminal-font"]').click();
    await expect(
      page.locator('[data-iori-state="terminal-font-saved"]'),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Notifications", exact: true })
      .click();
    const notifications = page.getByRole("switch", {
      name: "Completion and failure notifications",
      exact: true,
    });
    await notifications.uncheck();
    await expect(notifications).not.toBeChecked();
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page
      .getByRole("button", { name: "Notifications", exact: true })
      .click();
    await expect(notifications).not.toBeChecked();
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await expect(font).toHaveValue("monospace");
    await expect(maximize).not.toBeChecked();
  },
);

test(
  "Terminalのフォント名が完全一致してもカンマの後ろで別の候補を選べる",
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
        if (command === "native_font_families") {
          socket.send(
            JSON.stringify({ id, result: ["Noto Sans", "Noto Sans JP"] }),
          );
        } else bridge.send(message);
      });
    });
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const font = page.getByRole("combobox", { name: "Font name" });
    await font.fill("JetBrains Mono, Noto Sans");
    await expect(font).toHaveAttribute("aria-expanded", "true");
    const japanese = page.getByRole("option", { name: "Noto Sans JP" });
    await expect(japanese).toBeVisible();
    await japanese.click();
    await expect(font).toHaveValue("JetBrains Mono, Noto Sans JP");
    await expect(japanese).toBeHidden();
  },
);

test(
  "スマホの表示設定では縦向きでも横向きでもタブのダブルクリック設定を表示しない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Display", exact: true }).tap();
    for (const size of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await expect(
        page.getByRole("switch", {
          name: "Show PR and CI status in the sidebar",
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("switch", { name: "Double-click a tab to maximize" }),
      ).toBeHidden();
    }
  },
);

test(
  "キーボード設定で下へ移動を繰り返しても行とボタンが画面内に残る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Keyboard", exact: true }).tap();
    const band = page.getByRole("list", { name: "Key band" });
    const down = page.getByRole("button", { name: "Esc Move down" });
    const row = band.getByRole("listitem").filter({ has: down });
    const keys = band.getByRole("code");
    await expect(keys.first()).toHaveText("Esc");
    const count = await keys.count();
    for (let position = 1; position < count; position++) {
      await down.tap();
      await expect(keys.nth(position)).toHaveText("Esc");
      await expect(row).toBeInViewport({ ratio: 1 });
      await expect(down).toBeInViewport({ ratio: 1 });
    }
    await expect(
      row.getByRole("button", { name: "Esc Drag to reorder" }),
    ).toBeFocused();
  },
);

test(
  "キーボード設定でドラッグ中の行が浮き、Escapeで設定を閉じずに元の順序に戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Keyboard", exact: true }).tap();
    const band = page.getByRole("list", { name: "Key band" });
    const keys = band.getByRole("code").filter({ hasText: /^(Esc|Ctrl|Alt)$/ });
    const handle = page.getByRole("button", { name: "Esc Drag to reorder" });
    const row = band.getByRole("listitem").filter({ has: handle });
    await keys.last().scrollIntoViewIfNeeded();
    await handle.hover();
    await page.mouse.down();
    await keys.nth(1).hover();
    await keys.last().hover();
    await expect(row).toHaveAttribute("data-iori-dragging", "true");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(row).not.toHaveAttribute("data-iori-dragging", "true");
    await expect(keys).toHaveText(["Esc", "Ctrl", "Alt"]);
  },
);

test(
  "キーボード設定でキーにabを入力しても先頭のAだけを追加しない",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Keyboard", exact: true }).tap();
    await page.getByRole("button", { name: "Add a key" }).tap();
    const key = page.getByRole("textbox", { name: "Key", exact: true });
    await key.fill("ab");
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await expect(page.getByRole("alert")).toHaveText(
      "Enter one key or one text string.",
    );
    await expect(key).toHaveValue("ab");
    await expect(page.getByRole("code").filter({ hasText: /^A$/ })).toHaveCount(
      0,
    );
  },
);

test(
  "キーボード設定でつまみを離さずにキーを2つ下へ、続いて2つ上へドラッグできる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Keyboard", exact: true }).tap();
    const band = page.getByRole("list", { name: "Key band" });
    const rows = band.getByRole("listitem").filter({
      has: page.getByRole("code").filter({ hasText: /^(Esc|Ctrl|Alt)$/ }),
    });
    const keys = rows.getByRole("code");
    const handle = band.getByRole("button", { name: "Esc Drag to reorder" });
    await keys.last().scrollIntoViewIfNeeded();
    const session = await page.context().newCDPSession(page);
    const moveToKey = async (position: number) => {
      const box = (await keys.nth(position).boundingBox())!;
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
    };
    try {
      for (const [start, middle, end] of [
        [0, 1, 2],
        [2, 1, 0],
      ] as const) {
        const grip = (await handle.boundingBox())!;
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
          ],
        });
        // Start the drag within the same row, then cross both neighbours.
        await moveToKey(start);
        for (const position of [middle, end]) {
          await moveToKey(position);
          await expect(rows.nth(position)).not.toHaveCSS("transform", "none");
        }
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await expect(keys.nth(end)).toHaveText("Esc");
      }
    } finally {
      await session.detach();
    }
  },
);

test(
  "狭い画面で文字を拡大してもキーバーのキー名と表示スイッチを一緒に確認できる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Display", exact: true }).tap();
    const increase = page.getByRole("button", { name: "Increase text size" });
    for (let i = 0; i < 8; i++) await increase.tap();
    await expect(increase).toBeDisabled();
    await page.getByRole("button", { name: "Back to the settings list" }).tap();
    await page.setViewportSize({ width: 320, height: 650 });
    await page.getByRole("button", { name: "Keyboard", exact: true }).tap();
    const band = page.getByRole("list", { name: "Key band" });
    for (const key of ["Shift+Tab", "Ctrl+C"]) {
      const toggle = band.getByRole("switch", { name: `Show “${key}”` });
      await toggle.scrollIntoViewIfNeeded();
      const label = band.getByRole("code").filter({ hasText: key });
      await expect(label).toBeVisible();
      await expect(label).toBeInViewport({ ratio: 1 });
      await expect(toggle).toBeInViewport({ ratio: 1 });
    }
  },
);

test(
  "Hostの接続先を保存して再読込後も表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    const address = page.locator('[data-iori-field="address"]');
    const original = await address.inputValue();
    const updated = `${original}\n127.0.0.1:49001`;
    await address.fill(updated);
    await page.locator('[data-iori-action="save-address"]').click();
    await expect(
      page.getByText("Settings saved", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    await expect(address).toHaveValue(updated);
  },
);

test(
  "表示の文字サイズを12pxから24pxのステッパーで変更・リセットし再読込後も保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Display", exact: true }).click();

    const html = page.locator("html");
    const value = page.locator('[data-iori-value="display-text-size"]');
    const decrease = page.locator(
      '[data-iori-action="display-text-size-decrease"]',
    );
    const increase = page.locator(
      '[data-iori-action="display-text-size-increase"]',
    );
    const reset = page.locator('[data-iori-action="display-text-size-reset"]');

    await expect(html).toHaveCSS("font-size", "16px");
    await expect(value).toHaveText("16px (100%)");
    await expect(reset).toBeHidden();

    for (let i = 0; i < 8; i++) {
      await increase.click();
    }
    await expect(value).toHaveText("24px (150%)");
    await expect(html).toHaveCSS("font-size", "24px");
    await expect(increase).toBeDisabled();
    await expect(reset).toBeVisible();

    await page.reload();
    await expect(html).toHaveCSS("font-size", "24px");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Display", exact: true }).click();
    await expect(value).toHaveText("24px (150%)");

    await reset.click();
    await expect(value).toHaveText("16px (100%)");
    await expect(html).toHaveCSS("font-size", "16px");
    await expect(reset).toBeHidden();

    for (let i = 0; i < 4; i++) {
      await decrease.click();
    }
    await expect(value).toHaveText("12px (75%)");
    await expect(html).toHaveCSS("font-size", "12px");
    await expect(decrease).toBeDisabled();
  },
);

test(
  "PCのCtrl+/-/0ショートカットで文字サイズを変更・リセットし保存する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app, clientPlatform }) => {
    const saved = fontSizeSaved(page, clientPlatform, 18);
    await app.open(page);
    const html = page.locator("html");
    await expect(html).toHaveCSS("font-size", "16px");

    await page.keyboard.press("Control+Equal");
    await expect(html).toHaveCSS("font-size", "17px");
    await page.keyboard.press("Control+Equal");
    await expect(html).toHaveCSS("font-size", "18px");

    await saved;
    await page.reload();
    await expect(html).toHaveCSS("font-size", "18px");

    await page.keyboard.press("Control+Minus");
    await expect(html).toHaveCSS("font-size", "17px");

    await page.keyboard.press("Control+0");
    await expect(html).toHaveCSS("font-size", "16px");
  },
);

test(
  "設定の未保存確認ダイアログで保存すると成功時のみ移動し失敗時は留まる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    const relayUrl = page.locator('[data-iori-field="relay-url"]');
    await relayUrl.fill("https://relay.example.test");

    await app.faults.fail("host.relay.set");
    await page.getByRole("tab", { name: "This device" }).click();
    const confirm = page.locator(
      '[data-iori-view="settings-discard-confirmation"]',
    );
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(relayUrl).toBeVisible();
    await expect(
      page.locator('[data-iori-view="relay"]').getByRole("alert"),
    ).toBeVisible();

    await app.faults.clear();
    await page.getByRole("tab", { name: "This device" }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "General", exact: true }),
    ).toBeVisible();
  },
);

test(
  "設定の取得失敗中にワークスペースを開いても再試行で保存済み設定を復元する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const display = async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Display", exact: true }).click();
    };
    await display();
    const maximize = page.getByRole("switch", {
      name: "Double-click a tab to maximize",
    });
    await maximize.uncheck();
    await expect(
      page.getByRole("status").filter({ hasText: "Saved" }).first(),
    ).toBeVisible();
    await app.faults.fail("native:native_load_client_preferences");
    await page.reload();
    await openFolder(page, app);
    await display();
    await expect(maximize).toBeChecked();
    await app.faults.clear();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(maximize).not.toBeChecked();
  },
);

test(
  "別の設定を保存すると失敗した変更も再度保存する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const display = async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Display", exact: true }).click();
    };
    await display();
    const maximize = page.getByRole("switch", {
      name: "Double-click a tab to maximize",
    });
    await app.faults.fail("native:native_save_client_preferences");
    await maximize.click();
    await expect(
      page.getByText("Could not save settings. Choose it again to retry."),
    ).toBeVisible();
    await app.faults.clear();
    await page
      .getByRole("button", { name: "Notifications", exact: true })
      .click();
    await page
      .getByRole("switch", {
        name: "Completion and failure notifications",
        exact: true,
      })
      .uncheck();
    await expect(
      page.getByRole("status").filter({ hasText: "Saved" }).first(),
    ).toBeVisible();
    await page.reload();
    await display();
    await expect(maximize).not.toBeChecked();
  },
);

test(
  "未訪問のGitと非Gitのワークスペースへ切り替えても読み込み中に設定項目と目次を保ち、前の値を出さない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const repo = app.folder + "-repo";
    const notes = app.folder + "-notes";
    await mkdir(repo);
    await mkdir(notes);
    await repository(repo);
    for (const path of [app.folder, repo, notes]) {
      await app.request("folders.open", { path });
      await app.request("workspace.commands.set", {
        path,
        commands: [
          { id: "build", name: "Build " + path, command: "echo build" },
        ],
      });
    }
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Workspace", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings" });
    const command = page.getByRole("textbox", { name: "Command name" });
    const contents = page.getByRole("button", { name: "Contents" });
    const add = page.getByRole("button", { name: "Add command", exact: true });
    const pattern = page.getByRole("textbox", { name: "Exclude Pattern..." });
    const heading = (name: string) =>
      page.getByRole("heading", { name, exact: true });
    await expect(command).toHaveValue("Build " + app.folder);
    await expect(pattern).toBeEnabled();
    await expect(contents).toBeInViewport();
    const checkWorkspace = async (path: string, gitSections: number) => {
      await app.faults.hold("workspace.commands.get");
      await app.faults.hold("workspace.files.get");
      await nav.getByTitle(path, { exact: true }).click();
      await expect(heading("Run commands")).toBeVisible();
      await expect(page.getByText(/You can use IORI_PORT/)).toBeVisible();
      await expect(add).toBeDisabled();
      await expect(command).toHaveCount(0);
      await expect(heading("Exclude")).toBeVisible();
      await expect(page.getByText(/Configure glob patterns/)).toBeVisible();
      await expect(pattern).toBeDisabled();
      await expect(heading("Git")).toHaveCount(gitSections);
      await expect(heading("Remotes and websites")).toHaveCount(gitSections);
      await expect(contents).toBeInViewport();
      await app.faults.clear();
      await expect(command).toHaveValue("Build " + path);
      await expect(add).toBeEnabled();
      await expect(pattern).toBeEnabled();
      await expect(contents).toBeInViewport();
    };
    await app.faults.hold("repository.git.settings");
    await checkWorkspace(repo, 1);
    await checkWorkspace(notes, 0);
  },
);

test(
  "未訪問のHostへ切り替えても読み込み中に連携の設定項目と目次を保ち、前のサイトを出さない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    const { origin, token } = await app.host.forge();
    await app.request("forge.token.set", { origin, token });
    await app.open(page);
    await hostSettings(page, app.hostKey, "open-connection");
    const nav = page.getByRole("navigation", { name: "Settings" });
    const site = page.getByText(origin, { exact: true });
    const contents = page.getByRole("button", { name: "Contents" });
    const add = page.getByRole("button", { name: "Add site", exact: true });
    await expect(site).toBeVisible();
    await expect(contents).toBeInViewport();
    await app.faults.hold("forge.sites", { hostKey: second.hostKey });
    await nav.locator(`[data-iori-host-key="${second.hostKey}"]`).click();
    await expect(add).toBeDisabled();
    await expect(
      page.getByRole("heading", { name: "Forgejo and Gitea" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Register a token for each site/),
    ).toBeVisible();
    await expect(site).toHaveCount(0);
    await expect(contents).toBeInViewport();
    await app.faults.clear();
    await expect(add).toBeEnabled();
    await expect(page.getByText("No sites yet.")).toBeVisible();
    await expect(contents).toBeInViewport();
  },
);

test(
  "作業中とは別のHostで接続先とRelayを編集し、保存失敗後も同じHostで再試行できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Host", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings" });
    const first = nav.locator(`[data-iori-host-key="${app.hostKey}"]`);
    const other = nav.locator(`[data-iori-host-key="${second.hostKey}"]`);
    await first.click();
    const name = page.getByRole("textbox", { name: "Host display name" });
    await name.fill("Build machine");
    const address = page.locator('[data-iori-field="address"]');
    const modified = (await address.inputValue()) + "\n127.0.0.1:49001";
    await address.fill(modified);
    const relay = page.getByLabel("Relay URL");
    await relay.fill("https://relay.example.test");
    await page.getByRole("button", { name: "Contents" }).click();
    await page.getByRole("menuitem", { name: "Devices" }).click();
    await expect(
      page.getByRole("heading", { name: "Devices", exact: true }),
    ).toBeFocused();
    await app.faults.fail("host.relay.set");
    await other.click();
    const confirm = page.getByRole("dialog", { name: "Save changes?" });
    await expect(confirm).toContainText("Host display name");
    await expect(confirm).toContainText("Address");
    await expect(confirm).toContainText("Relay");
    const save = confirm.getByRole("button", { name: "Save all" });
    await save.click();
    await expect(confirm).toBeHidden();
    await expect(
      page.locator('[data-iori-view="relay"]').getByRole("alert"),
    ).toBeInViewport();
    await expect(address).toHaveValue(modified);
    await expect(name).toHaveValue("Build machine");
    expect((await app.request("host.info", {})).hostName).toBe("Build machine");
    expect((await second.request("host.info", {})).hostName).toBe(
      second.hostName,
    );
    await expect(first).toHaveAttribute("aria-current", "page");
    await app.faults.clear();
    await other.click();
    await save.click();
    await expect(other).toHaveAttribute("aria-current", "page");
    await expect(name).toHaveValue("");
    await expect(relay).toHaveValue("");
    await first.click();
    await expect(name).toHaveValue("Build machine");
    await expect(address).toHaveValue(modified);
    await expect(relay).toHaveValue(/relay\.example\.test/);
  },
);

test(
  "ワークスペースの対象が消えても別のHostの同名フォルダーへ切り替わらない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    await app.request("folders.open", { path: app.folder });
    await second.request("folders.open", { path: second.folder });
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Workspace", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings" });
    await expect(nav.getByRole("button", { name: /project/ })).toHaveCount(2);
    await nav.getByRole("searchbox").fill(second.folder);
    await expect(nav.getByRole("button", { name: /project/ })).toHaveCount(1);
    await nav.getByRole("button", { name: /project/ }).click();
    await expect(
      page.getByRole("heading", { name: "Commands", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Git", exact: true }),
    ).toHaveCount(0);
    await second.request("folders.sidebar.remove", { path: second.folder });
    await expect(
      page.getByText("This workspace is no longer available."),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back to list", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Commands", exact: true }),
    ).toHaveCount(0);
  },
);
