import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { launch } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  sendLine,
  terminalId,
  useLoopbackHost,
  visibleTerminal,
} from "./fixtures/test.ts";

async function startServer() {
  const server = createServer((request, response) => {
    const body = `forwarded ${request.url}`;
    response.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
    });
    response.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

test(
  "同じPCのTerminalではlocalhostを直接開き、ポートの割り当てだけを表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, context, registeredApp: app }) => {
    await useLoopbackHost(app);
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Bash");
    await using server = await startServer();
    const { port } = server.address() as AddressInfo;
    const link = `http://localhost:${port}/preview?q=1#part`;
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(terminal, `printf '\\033[2J\\033[H%s\\n' '${link}'`);
    await app.terminalText(id, "\x1b[H" + link);
    const screen = terminal.locator(".xterm-screen");
    const position = { x: 1, y: 1 };
    await screen.hover({ position });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    const opened = context.waitForEvent("page");
    await screen.click({ position });
    const preview = await opened;
    await expect(preview).toHaveURL(link);
    await preview.close();
    await page.getByRole("button", { name: "Ports", exact: true }).click();
    const popover = page.locator('[data-slot="popover-content"]');
    await expect(popover).toContainText("IORI_PORT");
    await expect(
      popover.getByRole("textbox", { name: "Port number" }),
    ).toHaveCount(0);
  },
);

test(
  "PCでポートを転送しローカルアドレスから応答を受け取って停止する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const server = await startServer();
    const address = server.address() as AddressInfo;
    try {
      await app.open(page);
      const ports = page.getByRole("button", {
        name: /^(?:Ports|Forwarded ports \(\d+\))$/u,
      });
      await expect(ports).toHaveAccessibleName("Ports");
      await ports.click();
      const popover = page.locator('[data-slot="popover-content"]');
      await expect(
        popover.getByRole("heading", {
          name: "Forward a port",
          exact: true,
        }),
      ).toBeVisible();
      await popover
        .getByRole("textbox", { name: "Port number", exact: true })
        .fill(String(address.port));
      await popover
        .getByRole("button", { name: "Forward", exact: true })
        .click();
      const localAddress = popover.getByText(/^127\.0\.0\.1:\d+$/u);
      await expect(localAddress).toBeVisible();
      const localPort = Number(
        (await localAddress.textContent())?.split(":")[1],
      );
      expect(Number.isInteger(localPort)).toBe(true);

      const response = await fetch(
        `http://127.0.0.1:${localPort}/port-forward`,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("forwarded /port-forward");

      await popover
        .getByRole("button", { name: "Stop forwarding", exact: true })
        .click();
      await expect(localAddress).toHaveCount(0);
      await expect(
        popover.getByText("No forwarded ports", { exact: true }),
      ).toBeVisible();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
