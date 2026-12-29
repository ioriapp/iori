import type { Page } from "@playwright/test";
import { inviteToText } from "../../packages/protocol/src/index.ts";
import { test, expect } from "./fixtures/test.ts";
import { hostSettings } from "./fixtures/journeys.ts";

async function addHost(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: /^Host\b/ }).click();
  await page
    .getByRole("dialog", { name: "Settings" })
    .getByRole("button", { name: "Add Host", exact: true })
    .click();
}

async function enterInvitation(page: Page, invitation: string) {
  await page
    .getByRole("textbox", { name: "Invitation", exact: true })
    .fill(invitation);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

test(
  "Host追加時は登録の確認に進むと招待の案内に代わって登録先のHost名が表示される",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.open(page);
    await addHost(page);
    const dialog = page.getByRole("dialog");
    const issue = dialog.getByText(/Run iori-host invite/);
    const paste = dialog.getByText(/paste the invitation code/i);
    await expect(issue).toBeVisible();
    await expect(paste).toBeVisible();
    await enterInvitation(page, second.inviteText);
    await expect(dialog).toHaveAccessibleName("Confirm registration");
    await expect(
      dialog.getByText(second.hostName, { exact: true }),
    ).toBeVisible();
    await expect(issue).toHaveCount(0);
    await expect(paste).toHaveCount(0);
  },
);

test(
  "登録済みHostを開く、閉じる操作では招待を使わず、更新時も初回の登録日時と順序を保つ",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const observer = await app.addDevice();
    await observer.app.open(observer.page);
    await hostSettings(observer.page, app.hostKey, "open-devices");
    const names = observer.page.locator('[data-iori-value="device-name"]');
    const before = (await app.request("devices.list", {})).devices;
    await expect(names).toHaveText(before.map((device) => device.name));

    await app.registerHost(await app.addHost());
    const code = inviteToText((await app.request("invite.create", {})).invite);
    let pairRequests = 0;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (typeof payload !== "string" || !payload.includes("native_request"))
          return;
        const { command, args } = JSON.parse(payload);
        if (
          command === "native_request" &&
          JSON.parse(args.json).method === "pair"
        )
          pairRequests++;
      });
    });
    await app.open(page);
    const dialog = page.getByRole("dialog", {
      name: "This Host is already registered",
    });
    for (const action of ["Open this Host", "Close"]) {
      await addHost(page);
      await enterInvitation(page, code);
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Register", exact: true }),
      ).toHaveCount(0);
      await dialog.getByRole("button", { name: action, exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    expect(pairRequests).toBe(0);
    expect((await app.request("devices.list", {})).devices).toEqual(before);

    await addHost(page);
    await enterInvitation(page, code);
    await dialog
      .getByRole("button", { name: "Update address or device name" })
      .click();
    const name = dialog.getByRole("textbox", { name: "This device’s name" });
    await expect(name).toHaveValue("UI test");
    await name.fill("Office laptop");
    await dialog.getByRole("button", { name: "Update registration" }).click();
    await expect(dialog).toBeHidden();
    const after = before.map((device) =>
      device.name === "UI test" ? { ...device, name: "Office laptop" } : device,
    );
    await expect(names).toHaveText(after.map((device) => device.name));
    expect(pairRequests).toBe(1);
    expect((await app.request("devices.list", {})).devices).toEqual(after);
  },
);

test(
  "招待の再発行でコピー済み表示をリセットし、登録を解除したデバイスを再登録できる",
  { tag: "@desktop" },
  async ({ page, context, registeredApp: app }) => {
    await context.grantPermissions(["clipboard-write"]);
    await app.open(page);
    await hostSettings(page, app.hostKey, "open-devices");
    const invite = page.getByRole("button", {
      name: "Invite a new device",
      exact: true,
    });
    const invitation = page.getByRole("textbox", {
      name: "Invitation",
      exact: true,
    });
    const copy = page.getByRole("button", {
      name: "Copy invitation",
      exact: true,
    });
    const copied = page.getByRole("button", { name: "Copied", exact: true });
    await invite.click();
    const qr = page.getByRole("button", {
      name: "Enlarge Host invitation QR code",
    });
    await expect(qr).toBeEnabled();
    await expect(qr).toBeInViewport({ ratio: 1 });
    const first = await invitation.inputValue();
    await copy.click();
    await expect(copied).toBeVisible();
    await invite.click();
    await expect(invitation).not.toHaveValue(first);
    await expect(copy).toBeVisible();
    await expect(copied).toHaveCount(0);
    const device = await app.addDevice({ register: false });
    await device.app.open(device.page);
    const registered = page.locator('[data-iori-state="device-registered"]');
    const revoke = page.getByRole("button", { name: "Revoke", exact: true });
    const register = async (name: string) => {
      await enterInvitation(device.page, await invitation.inputValue());
      await expect(
        device.page.getByRole("heading", { name: "Confirm registration" }),
      ).toBeVisible();
      await device.page
        .getByRole("textbox", { name: "This device’s name" })
        .fill(name);
      await device.page
        .getByRole("button", { name: "Register", exact: true })
        .click();
      await expect(registered).toContainText(name);
    };
    await register("Invited device");
    await revoke.click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Revoke registration", exact: true })
      .click();
    await expect(
      device.page.locator('[data-iori-view="revoked"]'),
    ).toBeVisible();
    await expect(
      device.page.getByRole("button", { name: "Add folder", exact: true }),
    ).toHaveCount(0);
    await expect(registered).toHaveCount(0);
    await expect(revoke).toHaveCount(0);
    await invite.click();
    await device.page.getByRole("button", { name: "Register again" }).click();
    await register("Reconnected device");
    await expect(
      device.page.getByRole("button", { name: "Add folder", exact: true }),
    ).toBeVisible();
  },
);

test(
  "別のHostの登録中に切断したHostへ自動で再接続する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.open(page);
    const first = page.locator(
      `[data-iori-host-key="${app.hostKey}"][aria-expanded]`,
    );
    const connected = first.getByRole("img", {
      name: "Connected",
      exact: true,
    });
    await expect(connected).toBeVisible();
    await addHost(page);
    await enterInvitation(page, second.inviteText);
    await app.faults.hold("pair");
    const register = page.getByRole("button", {
      name: "Register",
      exact: true,
    });
    await register.click();
    await app.host.stop();
    await expect(first.locator('[aria-label="Connected"]')).toHaveCount(0);
    await app.faults.clear();
    await expect(page.getByRole("dialog")).toBeHidden();
    await app.host.start();
    await expect(connected).toBeVisible();
  },
);
