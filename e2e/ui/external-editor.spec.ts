import type { Page } from "@playwright/test";
import { EventEmitter, on } from "node:events";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import type {
  ExternalEditor,
  ExternalEditorOpenRequest,
} from "../../apps/client/src/external-editor/types.ts";
import {
  test,
  expect,
  openFolder,
  registerWebHost,
  sendLine,
  terminalId,
  visibleTerminal,
  type App,
} from "./fixtures/test.ts";
import { launch, sidebar } from "./fixtures/journeys.ts";
import { openReading, repository } from "./support/reading.ts";

const code: ExternalEditor = {
  id: "code",
  kind: "vscode",
  name: "VS Code",
  path: "/bin/code",
  supportsRemoteSsh: true,
};
const sublime: ExternalEditor = {
  id: "sublime",
  kind: "sublime",
  name: "Sublime Text",
  path: "/bin/subl",
  supportsRemoteSsh: false,
};
const desktop = { tag: ["@desktop", "@web-only"] };
const menu = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const row = (page: Page, app: App) =>
  page.locator(`[data-iori-worktree-path=${JSON.stringify(app.folder)}]`);
const chooser = (page: Page) =>
  page.getByRole("dialog", { name: "Open in External Editor" });
const choose = "Open in External Editor…";
const direct = "Open in VS Code";
const right = { button: "right" as const };
type EditorWindow = Window & {
  listEditors: () => Promise<ExternalEditor[]>;
  __ioriExternalEditorsTest: {
    list: () => Promise<ExternalEditor[]>;
    open: (request: ExternalEditorOpenRequest) => Promise<void>;
  };
  recordEditorOpen: (request: ExternalEditorOpenRequest) => Promise<void>;
};

async function desktopEditors(
  page: Page,
  app: App,
  editors: ExternalEditor[],
  local = true,
) {
  const events = new EventEmitter();
  const requests = on(events, "open");
  let count = 0;
  let failure: string | undefined;
  await page.exposeFunction("listEditors", () => editors);
  await page.exposeFunction(
    "recordEditorOpen",
    (request: ExternalEditorOpenRequest) => {
      if (failure) throw new Error(JSON.stringify({ code: failure }));
      count++;
      events.emit("open", request);
    },
  );
  await page.addInitScript(() => {
    const client = window as unknown as EditorWindow;
    client.__ioriExternalEditorsTest = {
      list: client.listEditors,
      open: client.recordEditorOpen,
    };
  });
  // The development bridge lacks desktop setup and SSH discovery.
  const url = new URL(app.url).searchParams.get("iori-bridge")!;
  await page.routeWebSocket(url, (socket) => {
    const bridge = socket.connectToServer();
    let initial: number;
    socket.onMessage((message) => {
      const { id, command } = JSON.parse(String(message)) as {
        id: number;
        command: string;
      };
      if (command === "native_host_setup_status") {
        socket.send(
          JSON.stringify({
            id,
            result: { installed: true, host: { publicKey: app.hostKey } },
          }),
        );
      } else if (command === "native_ssh_candidates") {
        socket.send(
          JSON.stringify({ id, result: ["build-alias", "build-alias-dev"] }),
        );
      } else {
        if (command === "native_initial_state") initial = id;
        bridge.send(message);
      }
    });
    bridge.onMessage((message) => {
      const response = JSON.parse(String(message)) as {
        id?: number;
        result?: {
          canSetupHost?: boolean;
          hosts: { sshDestination?: string }[];
        };
      };
      if (response.id === initial && response.result) {
        response.result.canSetupHost = local;
        if (!local) response.result.hosts[0].sshDestination = "dev@builder";
        socket.send(JSON.stringify(response));
      } else socket.send(message);
    });
  });
  return {
    next: async () =>
      (await requests.next()).value![0] as ExternalEditorOpenRequest,
    count: () => count,
    fail: (code: string) => {
      failure = code;
    },
  };
}

test(
  "同じPCで検出結果を再読み込みし、worktreeの両メニューから一度だけの選択と既定の選択を使い分ける",
  desktop,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const installed: ExternalEditor[] = [];
    const requests = await desktopEditors(page, app, installed);
    await app.open(page);
    await openFolder(page, app);
    const worktree = row(page, app);
    const dialog = chooser(page);
    await worktree.click(right);
    await menu(page, choose).click();
    await expect(dialog).toContainText("No supported editors were found.");
    installed.push(code, sublime);
    const reload = dialog.getByRole("button", { name: "Reload" });
    await expect(reload).toBeInViewport({ ratio: 1 });
    await reload.click();
    await dialog.getByRole("radio", { name: "Sublime Text" }).check();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    expect(await requests.next()).toMatchObject({
      path: app.folder,
      targetKind: "folder",
      mode: "local",
      editorId: sublime.id,
    });
    await page.locator('[data-iori-action="worktree-menu"]').click();
    await menu(page, choose).click();
    await dialog.getByRole("radio", { name: "VS Code" }).check();
    await dialog.getByRole("checkbox", { name: "Set as Default" }).check();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await worktree.click(right);
    await expect(menu(page, direct)).toBeVisible();
    await expect(menu(page, "Open in Another Editor…")).toBeVisible();
  },
);

test(
  "保存済みの既定エディターが検出されなくても、設定を選び直せて、開くときは候補から選ぶ",
  desktop,
  async ({ page, registeredApp: app }) => {
    // Older versions could save "cursor", which is no longer detected.
    const installed = [{ ...code, id: "cursor", name: "Old Editor" }, sublime];
    const requests = await desktopEditors(page, app, installed);
    await app.open(page);
    await openFolder(page, app);
    const settings = button(page, "Settings");
    const closeSettings = page
      .getByRole("dialog", { name: "Settings" })
      .getByRole("button", { name: "Close", exact: true });
    const editor = page.getByRole("combobox", { name: "Default editor" });
    await settings.click();
    await editor.click();
    await page.getByRole("option", { name: /Old Editor/ }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Saved" }).first(),
    ).toBeVisible();
    installed[0] = code;
    await page.reload();
    await row(page, app).click(right);
    await expect(menu(page, direct)).toHaveCount(0);
    await menu(page, choose).click();
    const dialog = chooser(page);
    await dialog.getByRole("radio", { name: "VS Code" }).check();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    expect(await requests.next()).toMatchObject({ editorId: code.id });
    await settings.click();
    await expect(editor).toContainText("Default editor was not found.");
    await editor.click();
    await page
      .getByRole("option", { name: "Automatic (ask every time)" })
      .click();
    await expect(editor).toContainText("Automatic (ask every time)");
    await closeSettings.click();
    await expect(editor).toBeHidden();
  },
);

test(
  "エディターを選び直すとエラーが消え、対象がないときは設定を案内しない",
  desktop,
  async ({ page, registeredApp: app }) => {
    const requests = await desktopEditors(page, app, [
      code,
      sublime,
      ...["Zed", "VS Code Insiders", "VSCodium", "WebStorm"].map((name) => ({
        ...code,
        name,
        id: name,
        path: `/opt/${name}`,
      })),
    ]);
    await app.open(page);
    await openFolder(page, app);
    const trigger = page.locator('[data-iori-action="worktree-menu"]');
    await trigger.click();
    await menu(page, choose).click();
    const dialog = chooser(page);
    const open = dialog.getByRole("button", { name: "Open", exact: true });
    const settings = dialog.getByRole("button", { name: "Open Settings" });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(trigger).toBeFocused();
    await row(page, app).click(right);
    await menu(page, choose).click();
    requests.fail("editor_not_found");
    await dialog.getByRole("radio", { name: "VS Code", exact: true }).check();
    await page.setViewportSize({ width: 1024, height: 480 });
    await open.click();
    await expect(dialog).toContainText("VS Code was not found.");
    await expect(settings).toBeInViewport({ ratio: 1 });
    await dialog.getByRole("radio", { name: "Sublime Text" }).check();
    await expect(dialog).not.toContainText("VS Code was not found.");
    requests.fail("target_not_found");
    await open.click();
    await expect(dialog).toContainText("The file or folder was not found.");
    await expect(settings).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();
  },
);

test(
  "Filesで選択開始位置を渡し、保存失敗時は注意を表示して位置を渡さない",
  desktop,
  async ({ page, registeredApp: app }) => {
    const requests = await desktopEditors(page, app, [code]);
    await app.files({ "note.txt": "First\nSecond" });
    await openReading(page, app, false, "files");
    const file = page.getByRole("treeitem", { name: "note.txt", exact: true });
    await file.click();
    const content = page.locator('[data-iori-view="file-editor"] .cm-content');
    await expect(content).toContainText("Second");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Shift+ArrowLeft");
    const path = page.locator('[data-iori-part="file-header"] nav');
    await path.click(right);
    await menu(page, direct).click();
    expect(await requests.next()).toMatchObject({
      hostKey: app.hostKey,
      path: join(app.folder, "note.txt"),
      mode: "local",
      targetKind: "file",
      line: 2,
      column: 6,
    });
    await expect(content).toBeFocused();
    await app.faults.fail("files.write");
    await content.click();
    await page.keyboard.type("extra");
    await expect(
      page.locator('[data-iori-part="file-save-error"]'),
    ).toBeVisible();
    await content.click(right);
    await menu(page, direct).click();
    const dialog = chooser(page);
    await expect(dialog).toContainText(
      "Unsaved changes in Files won’t appear in VS Code.",
    );
    expect(requests.count()).toBe(1);
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    const second = await requests.next();
    expect(second.line).toBeUndefined();
    expect(second.column).toBeUndefined();
  },
);

test(
  "Gitの差分は右側の行で開き、削除ファイルを除く",
  desktop,
  async ({ page, registeredApp: app }) => {
    const requests = await desktopEditors(page, app, [code]);
    await repository(app.folder);
    await app.files({ "notes.md": "First\nSecond\n" });
    await unlink(join(app.folder, "image.png"));
    await openReading(page, app, false, "git");
    const list = page.locator('[data-iori-scroll="git-changes"]');
    await list.getByRole("button", { name: /image\.png/ }).click(right);
    await expect(menu(page, "Open in Files")).toBeVisible();
    await expect(menu(page, direct)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await list.getByRole("button", { name: /notes\.md/ }).click();
    const diff = page.locator(
      '[data-iori-part="git-diff-file"][data-path="notes.md"]',
    );
    await diff.getByText("Second", { exact: true }).click(right);
    await menu(page, direct).click();
    expect(await requests.next()).toMatchObject({
      path: join(app.folder, "notes.md"),
      line: 2,
    });
    await diff.locator('[data-kind="deleted"]').click(right);
    await menu(page, direct).click();
    const second = await requests.next();
    expect(second.line).toBeUndefined();
  },
);

test(
  "リモートHostではSSH対応候補から開き、既定を保って接続先を設定・解除する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const requests = await desktopEditors(page, app, [code, sublime], false);
    await app.open(page);
    await openFolder(page, app);
    const settings = button(page, "Settings");
    const closeSettings = page
      .getByRole("dialog", { name: "Settings" })
      .getByRole("button", { name: "Close", exact: true });
    await settings.click();
    const editor = page.getByRole("combobox", { name: "Default editor" });
    await editor.click();
    await expect(page.getByRole("option", { name: /VS Code/ })).toContainText(
      "SSH",
    );
    await page.getByRole("option", { name: "Sublime Text" }).click();
    await expect(editor).toContainText("Sublime Text");
    await closeSettings.click();
    await row(page, app).click(right);
    await menu(page, "Open in VS Code…").click();
    const dialog = chooser(page);
    const ssh = page.getByRole("combobox", { name: /SSH destination/ });
    const saveOpen = button(page, "Save destination and open");
    await expect(ssh).toHaveValue("dev@builder");
    await expect(
      dialog.getByRole("radio", { name: "Sublime Text" }),
    ).toHaveCount(0);
    await ssh.fill("dev:secret@builder");
    await expect(dialog).toContainText(
      "Enter the destination without a password.",
    );
    await expect(saveOpen).toBeDisabled();
    await ssh.fill("bad host");
    await expect(saveOpen).toBeDisabled();
    await ssh.fill("build-");
    await expect(
      page.getByRole("option", { name: "build-alias", exact: true }),
    ).toBeVisible();
    await ssh.fill("BUILD-ALIAS");
    await expect(ssh).toHaveAttribute("aria-expanded", "true");
    const otherAlias = page.getByRole("option", { name: "build-alias-dev" });
    await expect(otherAlias).toBeVisible();
    await ssh.press("ArrowDown");
    await ssh.press("Enter");
    await expect(ssh).toHaveValue("build-alias");
    await expect(otherAlias).toBeHidden();
    await saveOpen.click();
    expect(await requests.next()).toMatchObject({
      mode: "ssh",
      hostKey: app.hostKey,
      editorId: code.id,
      path: app.folder,
    });
    await settings.click();
    await expect(editor).toContainText("Sublime Text");
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    await expect(ssh).toHaveValue("build-alias");
    const remove = button(page, "Remove from list");
    const confirm = page.getByRole("dialog", {
      name: /Remove .* from the list/,
    });
    await remove.click();
    await expect(confirm).toContainText("ends the connection.");
    await expect(confirm).toContainText(
      "To use this Host again, connect with an invitation.",
    );
    await expect(confirm).toContainText(
      "The SSH destination for external editors will be removed.",
    );
    await confirm.getByRole("button", { name: "Cancel" }).click();
    const section = page.locator("#external-editor-ssh");
    await section.getByRole("button", { name: "Clear" }).click();
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await expect(section).toContainText("Settings saved");
    await remove.click();
    await expect(confirm).toContainText(
      "Saved connection information stays on this device.",
    );
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await ssh.fill("new-builder");
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await expect(section).toContainText("Settings saved");
    await closeSettings.click();
    await row(page, app).click(right);
    await expect(menu(page, direct)).toBeVisible();
  },
);

test(
  "Terminalのリンクで行と列を保持し、コピーと左クリックのFiles移動を保つ",
  desktop,
  async ({ page, registeredApp: app }) => {
    const requests = await desktopEditors(page, app, [code]);
    await app.files({ "note.txt": "line\n".repeat(41) + "target text" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Bash");
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(
      terminal,
      "printf 'note.txt:42:7\\n%.0s' {1..80}; printf '\\033[H%s\\n' 'note.txt:42:7'",
    );
    await app.terminalText(id, "\x1b[Hnote.txt:42:7");
    const screen = terminal.locator(".xterm-screen");
    const position = {
      x: 1,
      y: Math.floor((await screen.boundingBox())!.height * 0.9),
    };
    await screen.hover({ position });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    await screen.click({ ...right, position });
    await expect(menu(page, "Copy")).toBeVisible();
    await expect(menu(page, direct)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("menu")).toContainText("note.txt:42:7");
    await menu(page, direct).click();
    expect(await requests.next()).toMatchObject({
      path: join(app.folder, "note.txt"),
      line: 42,
      column: 7,
    });
    await expect(terminal.getByRole("textbox")).toBeFocused();
    // xterm activates links when the pointer moves between cells.
    await screen.hover();
    await screen.hover({ position });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    await screen.click({ position });
    await expect(
      page.getByRole("tab", { name: "Files", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("tab", { name: "Bash", exact: true }).click();
    await screen.dragTo(screen, {
      sourcePosition: position,
      targetPosition: { x: 180, y: position.y },
    });
    await screen.click({ ...right, position });
    await menu(page, "Copy").click();
    await screen.click({ ...right, position });
    await menu(page, "Search").click();
    const search = page.getByRole("textbox", {
      name: "Search terminal output",
    });
    await search.press("Control+v");
    await expect(search).toHaveValue("note.txt:42:7");
  },
);

async function hiddenActions(page: Page, app: App, mobile: boolean) {
  await openFolder(page, app, mobile);
  await sidebar(page, mobile);
  await page.locator('[data-iori-action="worktree-menu"]').click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: /Open in .*Editor|Open in VS Code/ }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await button(page, "Settings").click();
  if (mobile) await button(page, "General").click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
}

test(
  "モバイルのメニューと設定に外部エディターを表示しない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await hiddenActions(page, app, true);
    await expect(
      page.getByText("External editor", { exact: true }),
    ).toHaveCount(0);
  },
);

test.describe("WebUI", () => {
  test.use({ selfHostedWeb: true });

  test(
    "ブラウザのメニューと設定に外部エディターを表示しない",
    desktop,
    async ({ page, app }) => {
      await registerWebHost(page, app);
      await hiddenActions(page, app, false);
      await expect(button(page, "General")).toHaveCount(0);
      await page.getByRole("tab", { name: /^Host\b/ }).click();
      await expect(
        page.getByText("External editor", { exact: true }),
      ).toHaveCount(0);
    },
  );
});
