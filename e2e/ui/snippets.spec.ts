import type { Page } from "@playwright/test";
import { launch, openPath } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
  type App,
} from "./fixtures/test.ts";

async function openCli(page: Page, app: App, mobile = false) {
  await app.open(page);
  await openPath(page, app.folder, app.hostKey, mobile);
  await launch(page, app.cliId);
  const terminal = visibleTerminal(page);
  const id = await terminalId(terminal);
  await app.terminalText(id, "ACTOR_READY");
  return { terminal, id };
}

async function createSnippet(page: Page, name: string, body: string) {
  await page.getByRole("button", { name: "Snippets", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await dialog.getByRole("button", { name: "New snippet…" }).click();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByRole("textbox", { name: "Body" }).fill(body);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  return dialog;
}

test(
  "名前で検索したスニペットにTerminalで追記してから送信できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.request("snippet.save", {
      definition: { name: "Review", body: "Review the changes" },
    });
    const { terminal, id } = await openCli(page, app);
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Snippets" }),
    ).toHaveAccessibleDescription(
      "You can insert snippets when a Terminal is active.",
    );
    await page.locator('[data-iori-tab-kind="terminal"]').click();
    const dialog = await createSnippet(
      page,
      "Release notes",
      "Summarize changes",
    );
    const other = dialog.getByRole("button", { name: "Review", exact: true });
    await expect(other).toBeVisible();
    await dialog
      .getByRole("searchbox", { name: "Search snippets…" })
      .fill("release");
    await expect(other).toBeHidden();
    await dialog.getByRole("button", { name: "Release notes" }).click();
    // 挿入でEnterが送られると追記と別の行になり、CLIにはこの一行が届かない。
    await sendLine(terminal, " since Monday");
    await app.terminalText(id, 'ACTOR_INPUT:"Summarize changes since Monday"');
  },
);

test(
  "プレースホルダーの値を挿入後にTerminalで追記でき、元のスニペットを編集・削除できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { terminal, id } = await openCli(page, app);
    const dialog = await createSnippet(page, "Review", "Check {{target}}");
    await dialog.getByRole("button", { name: "Review", exact: true }).click();
    await dialog.getByRole("textbox", { name: "target" }).fill("README");
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await sendLine(terminal, " for typos");
    await app.terminalText(id, 'ACTOR_INPUT:"Check README for typos"');

    await terminal.getByRole("textbox").press("Control+Shift+e");
    const more = dialog.getByRole("button", { name: "More actions" });
    await more.click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await dialog
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Proofread");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const renamed = dialog.getByRole("button", { name: "Proofread" });
    await expect(renamed).toBeVisible();
    await more.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page
      .getByRole("dialog", { name: "Delete Proofread?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(dialog.getByRole("searchbox")).toBeVisible();
    await expect(renamed).toHaveCount(0);
  },
);

test(
  "別のHostのスニペットをHost名付きの検索結果から現在のTerminalに挿入できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    await second.request("snippet.save", {
      definition: { name: "Remote report", body: "Report build results" },
    });
    const { terminal, id } = await openCli(page, app);
    await page.getByRole("button", { name: "Snippets", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("searchbox").fill("report");
    const result = dialog.getByRole("button", {
      name: "Remote report · " + second.hostName,
      exact: true,
    });
    await expect(result).toContainText(second.hostName);
    await result.click();
    await sendLine(terminal, "");
    await app.terminalText(id, 'ACTOR_INPUT:"Report build results"');
  },
);

test(
  "スマホのキーの帯は既定でアイコンだけを表示し、その他の操作で状態を確認・変更してキーボード設定を開ける",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const { terminal } = await openCli(page, app, true);
    const more = terminal.getByRole("button", {
      name: "More actions",
      exact: true,
    });
    for (const name of [
      "Switch to live input",
      "Desktop width",
      "Paste",
      "Snippets",
      "Image",
    ]) {
      const action = terminal.getByRole("button", { name, exact: true });
      await expect(action).toBeVisible();
      await expect(action).toHaveText("");
    }
    await expect(more).toBeInViewport();
    await more.tap();
    const sheet = page.getByRole("dialog", { name: "More actions" });
    for (const name of ["Paste", "Snippets", "Image"])
      await expect(sheet.getByRole("button", { name, exact: true })).toHaveText(
        name,
      );
    await expect(
      sheet.getByRole("button", { name: "Phone Desktop width" }),
    ).toBeVisible();
    await sheet
      .getByRole("button", { name: "Batch Switch to live input" })
      .tap();
    await expect(
      terminal.getByRole("button", { name: "Switch to batch input" }),
    ).toBeVisible();
    await more.tap();
    await expect(
      sheet.getByRole("button", { name: "Live Switch to batch input" }),
    ).toBeVisible();
    await sheet.getByRole("button", { name: "Settings" }).tap();
    await expect(page.getByRole("list", { name: "Key band" })).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Show button names" }),
    ).not.toBeChecked();
  },
);

test(
  "スマホで下書きからスニペットを作成し、別のスニペットを挿入して元の下書きに戻せる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.request("snippet.save", {
      definition: { name: "Details", body: " Include examples." },
    });
    const { terminal } = await openCli(page, app, true);
    const input = terminal.getByRole("textbox", { name: "Type a message…" });
    await input.fill("Explain the change.");
    await terminal.getByRole("button", { name: "Snippets" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create from draft…" }).tap();
    await expect(dialog.getByRole("textbox", { name: "Body" })).toHaveValue(
      "Explain the change.",
    );
    await dialog
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Explain");
    await dialog.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(
      dialog.getByRole("button", { name: "Explain", exact: true }),
    ).toContainText("Explain the change.");
    await dialog.getByRole("button", { name: "Details", exact: true }).tap();
    await expect(input).toHaveValue("Explain the change. Include examples.");
    await terminal.getByRole("button", { name: "Undo" }).tap();
    await expect(input).toHaveValue("Explain the change.");
  },
);

test(
  "スマホでプレースホルダーの値をまとめて入力に挿入し、編集して送信できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.request("snippet.save", {
      definition: { name: "Review", body: "Review {{target}}" },
    });
    const { terminal, id } = await openCli(page, app, true);
    await terminal.getByRole("button", { name: "Snippets" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Review", exact: true }).tap();
    await dialog.getByRole("textbox", { name: "target" }).fill("docs");
    await dialog.getByRole("button", { name: "Insert", exact: true }).tap();
    const input = terminal.getByRole("textbox", { name: "Type a message…" });
    await expect(input).toHaveValue("Review docs");
    await input.pressSequentially(" first");
    await terminal.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(input).toHaveValue("");
    await app.terminalText(id, 'ACTOR_INPUT:"Review docs first"');
  },
);

test(
  "右クリックからすぐに検索・選択し、空欄でも値の入力後でもEnterで挿入できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.request("snippet.save", {
      definition: { name: "Preview", body: "Preview" },
    });
    await app.request("snippet.save", {
      definition: { name: "Review", body: "Check [{{target}}]" },
    });
    const { terminal, id } = await openCli(page, app);
    await terminal
      .locator('[data-iori-part="terminal-screen"]')
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Snippets" }).click();
    const dialog = page.getByRole("dialog");
    const search = dialog.getByRole("searchbox");
    const target = dialog.getByRole("textbox", { name: "target" });
    async function insertValue(value: string) {
      await expect(target).toBeFocused();
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await sendLine(terminal, "");
      await app.terminalText(id, 'ACTOR_INPUT:"Check [' + value + ']"');
    }

    await expect(search).toBeFocused();
    await page.keyboard.type("rev");
    await expect(search).toHaveValue("rev");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await insertValue("");

    await terminal.getByRole("textbox").press("Control+Shift+e");
    await expect(search).toBeFocused();
    await page.keyboard.press("Enter");
    await insertValue("README");
  },
);

test(
  "スマホで挿入したスニペットを一度の選択削除で消すと元の下書きだけが届く",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.request("snippet.save", {
      definition: { name: "Suffix", body: "DROP" },
    });
    const { terminal, id } = await openCli(page, app, true);
    const input = terminal.getByRole("textbox", { name: "Type a message…" });
    await input.fill("echo KEEP");
    await terminal.getByRole("button", { name: "Snippets" }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Suffix" })
      .tap();
    await expect(input).toHaveValue("echo KEEPDROP");
    for (let i = 0; i < "DROP".length; i++)
      await input.press("Shift+ArrowLeft");
    await input.press("Delete");
    await expect(input).toHaveValue("echo KEEP");
    await terminal.getByRole("button", { name: "Send", exact: true }).tap();
    await app.terminalText(id, 'ACTOR_INPUT:"echo KEEP"');
  },
);
