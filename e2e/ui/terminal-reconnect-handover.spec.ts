import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { openPath, launch, sidebar } from "./fixtures/journeys.ts";

test(
  "WebGL 2 が使えなくても再読み込みの前後でサイドバーを表示し同じTerminalで入力を続けられる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      const canvas = HTMLCanvasElement.prototype;
      canvas.getContext = new Proxy(canvas.getContext, {
        apply(target, receiver, args) {
          return args[0] === "webgl2"
            ? null
            : Reflect.apply(target, receiver, args);
        },
      });
    });
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");

    const terminal = visibleTerminal(page);
    const row = page.locator("[data-iori-terminal-row]");
    const screen = terminal.locator(".xterm-screen");
    await expect(row).toBeVisible();
    await expect(screen).toBeVisible();
    await sendLine(terminal, "value=retained; echo before:$value");
    await expect(screen).toContainText("before:retained");

    await page.reload();
    await expect(row).toBeVisible();
    await expect(screen).toBeVisible();
    await expect(screen).toContainText("before:retained");
    await sendLine(terminal, "echo after:$value");
    await expect(screen).toContainText("after:retained");
    expect(errors).toEqual([]);
  },
);

test(
  "スマホの会話でHost再起動後も画面の回転と高さにTerminalの列数と行数が追従する",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await app.open(page);
    await openPath(page, app.folder, app.hostKey, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: app.cliId, exact: true })
      .tap();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "ACTOR_READY");
    const cols = (await terminal.getAttribute("data-iori-cols"))!;
    const rows = (await terminal.getAttribute("data-iori-rows"))!;
    await app.host.stop();
    await expect(terminal).toHaveAttribute(
      "data-iori-stream-state",
      "disconnected",
    );
    await app.host.start();
    await expect(terminal).toHaveAttribute("data-iori-stream-state", "ready");

    // Typing would reclaim the size and hide the reconnect regression.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(terminal).not.toHaveAttribute("data-iori-cols", cols);
    expect(
      Number(await terminal.getAttribute("data-iori-cols")),
    ).toBeGreaterThan(Number(cols));
    expect(Number(await terminal.getAttribute("data-iori-rows"))).toBeLessThan(
      Number(rows),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(terminal).toHaveAttribute("data-iori-cols", cols);
    await expect(terminal).toHaveAttribute("data-iori-rows", rows);
    await page.setViewportSize({ width: 390, height: 500 });
    await expect(terminal).not.toHaveAttribute("data-iori-rows", rows);
    const reducedRows = Number(await terminal.getAttribute("data-iori-rows"));
    expect(reducedRows).toBeLessThan(Number(rows));
    const { terminals } = await app.request("terminal.list", {});
    expect(terminals.find((entry) => entry.id === id)).toMatchObject({
      cols: Number(cols),
      rows: reducedRows,
    });
  },
);

test(
  "Host再起動後にPCが再接続してもスマホの寸法を保ち、ウィンドウを変更するとPCに合わせる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const desktop = await app.addDevice();
    await desktop.app.open(desktop.page);
    await openPath(desktop.page, app.folder, app.hostKey);
    await launch(desktop.page, app.cliId);
    const computer = visibleTerminal(desktop.page);
    const id = await terminalId(computer);
    await desktop.app.terminalText(id, "ACTOR_READY");
    const desktopCols = (await computer.getAttribute("data-iori-cols"))!;
    await desktop.app.setOffline(true);
    await expect(computer).toHaveAttribute(
      "data-iori-stream-state",
      "disconnected",
    );

    // The sleeping PC never learns that the phone took over the Terminal.
    await app.open(page);
    await openPath(page, app.folder, app.hostKey, true);
    await sidebar(page, true);
    await page.locator(`[data-iori-terminal-row="${id}"]`).tap();
    const phone = visibleTerminal(page);
    await expect(phone).toHaveAttribute("data-iori-stream-state", "ready");
    const cols = (await phone.getAttribute("data-iori-cols"))!;
    const rows = (await phone.getAttribute("data-iori-rows"))!;
    expect(Number(cols)).toBeLessThan(Number(desktopCols));
    await app.setOffline(true);
    await expect(phone).toHaveAttribute(
      "data-iori-stream-state",
      "disconnected",
    );
    await app.host.restart();

    await desktop.app.setOffline(false);
    await expect(computer).toHaveAttribute("data-iori-stream-state", "ready");
    await app.setOffline(false);
    await expect(phone).toHaveAttribute("data-iori-stream-state", "ready");
    const { terminals } = await app.request("terminal.list", {});
    expect(terminals.find((entry) => entry.id === id)).toMatchObject({
      cols: Number(cols),
      rows: Number(rows),
    });

    await desktop.page.setViewportSize({ width: 1100, height: 700 });
    await expect(phone).not.toHaveAttribute("data-iori-cols", cols);
    const resizedCols = Number(await phone.getAttribute("data-iori-cols"));
    expect(resizedCols).toBeGreaterThan(Number(cols));
    expect(resizedCols).toBeLessThan(Number(desktopCols));
    await expect(computer).toHaveAttribute(
      "data-iori-cols",
      String(resizedCols),
    );
  },
);

test(
  "切断から戻ったTerminalを別のデバイスで続ける",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    const id = await terminalId(visibleTerminal(page));
    await sendLine(visibleTerminal(page), "printf 'FIRST:%s\\n' $$");
    const first = await app.terminalText(id, /FIRST:\d+\r?\n/);
    const pid = first.match(/FIRST:(\d+)/)![1];
    await app.setOffline(true);
    await expect(
      page.getByRole("img", { name: "Disconnected", exact: true }),
    ).toBeVisible();
    await app.setOffline(false);
    await expect(
      page
        .locator(`[data-iori-host-key="${app.hostKey}"][aria-expanded]`)
        .getByRole("img", { name: "Connected", exact: true }),
    ).toBeVisible();
    await sendLine(visibleTerminal(page), "printf 'RESTORED:%s\\n' $$");
    await app.terminalText(id, `RESTORED:${pid}`);
    const device = await app.addDevice();
    await device.page.setViewportSize({ width: 1100, height: 700 });
    await device.app.open(device.page);
    await openPath(device.page, app.folder, app.hostKey);
    await device.page.locator(`[data-iori-terminal-row="${id}"]`).click();
    await sendLine(visibleTerminal(device.page), "printf 'SECOND:%s\\n' $$");
    await device.app.terminalText(id, `SECOND:${pid}`);
    await app.terminalText(id, `SECOND:${pid}`);
    await expect(page.locator('[data-iori-state="disconnected"]')).toHaveCount(
      0,
    );
  },
);
