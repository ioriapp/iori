import assert from "node:assert/strict";
import { waitFor } from "../../verification/ui.mjs";
export async function openSidebar(screen) {
  // Decide in the same browser task, since a reload can replace the trigger.
  await waitFor(() =>
    screen.evaluate(`(()=>{
      const visible=e=>{
        const r=e.getBoundingClientRect();
        return r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&getComputedStyle(e).visibility!=='hidden';
      };
      const open='[data-slot="sidebar"][data-state="expanded"], [data-iori-view="mobile-list"]';
      if([...document.querySelectorAll(open)].some(visible))return true;
      const trigger=[...document.querySelectorAll('[data-iori-action="sidebar-toggle"], [data-iori-action="back-to-list"]')].find(visible);
      if(!trigger||trigger.disabled)return false;
      const r=trigger.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      if(!hit||!trigger.contains(hit))return false;
      trigger.click();
      return true;
    })()`),
  );
  await screen.wait('[data-sidebar="sidebar"]');
  await waitFor(() =>
    screen.evaluate(`(()=>{
    const sidebar=[...document.querySelectorAll('[data-sidebar="sidebar"]')].find(e=>{
      const r=e.getBoundingClientRect();
      return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&getComputedStyle(e).visibility!=='hidden';
    });
    if(!sidebar||sidebar.getAnimations().some(a=>a.playState==='running'||a.pending))return false;
    const r=sidebar.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return Boolean(hit&&sidebar.contains(hit));
  })()`),
  );
}
export async function closeSidebar(screen) {
  if (await screen.visible('[data-slot="sidebar"][data-state="expanded"]'))
    await screen.click('[data-iori-action="sidebar-toggle"]');
  await waitFor(
    async () => !(await screen.visible('[data-sidebar="sidebar"]')),
  );
}
const settingsTab = (scope) =>
  `[data-iori-view="settings"] [role="tab"][aria-controls$="-content-${scope}"]`;
export const settingsHosts =
  '[data-iori-view="settings"] nav [data-iori-host-key]';
export function selectedSettingsHost(screen) {
  return screen.attribute(
    `${settingsHosts}[aria-current="page"]`,
    "data-iori-host-key",
  );
}

export async function openSettingsSection(screen, section) {
  if (!(await screen.visible('[data-iori-view="settings"]'))) {
    // Settings lives in the mobile list and the PC sidebar.
    if (!(await screen.visible('[data-iori-action="settings-open"]')))
      await openSidebar(screen);
    // A fresh Android registration can show the notification choice while
    // the list opens. Close it through the same UI helper before Settings.
    if (await screen.visible('[data-iori-view="notification-permission"]'))
      await dismissNotificationPrompt({ screen });
    await screen.click('[data-iori-action="settings-open"]');
  }
  const back = '[data-iori-action="settings-back"]';
  if (await screen.visible(back)) await screen.click(back);
  if (section === "updates") {
    const updatesTab = settingsTab("updates");
    if (await screen.visible(updatesTab)) {
      if ((await screen.attribute(updatesTab, "aria-selected")) === "false")
        await screen.click(updatesTab);
      return;
    }
    section = "general";
  }
  const device = ["general", "display", "keyboard", "notifications"].includes(
    section,
  );
  const tab = settingsTab(device ? "device" : "host");
  // Upgrade scenarios register a Host and open General on the previous release.
  const selected = await screen.attribute(tab, "aria-selected");
  if (!selected && section === "devices") {
    await screen.click('[data-iori-action="open-devices"]');
    return;
  }
  if (selected === "false") await screen.click(tab);
  if (device) {
    await screen.click(`[data-iori-action="settings-${section}"]`);
    return;
  }
  if (section === "hosts") return;
  // The global Host tab defaults to the first row, which can differ from
  // the Host just registered or restored after restarting the Client.
  const key = await screen.evaluateAsync(
    "window.__TAURI__?.core.invoke('native_initial_state').then(state=>state.activeHostKey) ?? null",
  );
  await screen.click(
    key
      ? `${settingsHosts}[data-iori-host-key=${JSON.stringify(key)}]`
      : settingsHosts,
  );
  const chapter = `[data-iori-view="settings"] [data-chapter="${section}"] > h2`;
  await screen.reveal(chapter);
  await screen.evaluate(
    `document.querySelector(${JSON.stringify(chapter)}).scrollIntoView({block:"start"})`,
  );
}

export async function openWorkspaceSettings(screen, path, beforeSelect) {
  await openSidebar(screen);
  const row = `[data-iori-workspace-path=${JSON.stringify(path)}]`;
  if (await screen.visible('[data-sidebar="sidebar"][data-mobile="true"]'))
    await screen.longPress(row);
  else await screen.contextMenu(row);
  await screen.wait('[data-iori-action="workspace-settings"]');
  if (beforeSelect) await beforeSelect();
  await screen.click('[data-iori-action="workspace-settings"]');
  await screen.reveal('[data-iori-view="settings"] [data-chapter="git"] > h2');
}

export async function forgetHostFromSettings(screen, { record, shot }) {
  const invitation = await invite(screen);
  await screen.key("Escape");
  await openSettingsSection(screen, "devices");
  const hostKey = await selectedSettingsHost(screen);
  const deviceCount = await screen.evaluate(
    "document.querySelectorAll('[data-iori-row=\"device\"]').length",
  );
  await openSettingsSection(screen, "connection");
  await screen.click('[data-iori-action="host-forget"]');
  await screen.wait('[data-iori-view="host-forget-confirmation"]');
  await shot("host-forget-confirmation");
  await screen.key("Escape");
  // Escape cancels only the confirmation and keeps the Host detail open.
  assert.equal(await screen.visible('[data-iori-action="host-forget"]'), true);
  await screen.click('[data-iori-action="host-forget"]');
  await screen.click('[data-iori-action="host-forget-confirm"]');
  await waitFor(
    async () => !(await screen.visible('[data-iori-action="host-forget"]')),
  );
  await record("設定の接続から確認してHostを一覧から外す");
  await screen.click('[data-iori-action="settings-close"]');
  await register(screen, invitation, "開発用Chromium");
  assert.equal(await selectedSettingsHost(screen), hostKey);
  const afterDeviceCount = await screen.evaluate(
    "document.querySelectorAll('[data-iori-row=\"device\"]').length",
  );
  assert.equal(afterDeviceCount, deviceCount, "再登録で端末が二重に並ばない");
  await record("同じHostへの再登録後も端末の件数が変わらない", {
    deviceCount,
    afterDeviceCount,
  });
  await screen.click('[data-iori-action="settings-close"]');
}
// A fresh Android verification install may ask about notifications after
// registration or when Settings closes. Dismiss through the UI; changing
// OS permissions would hide this first-use state from notification scenarios.
export async function dismissNotificationPrompt(client) {
  const preferences = await client.screen.evaluate(
    "window.__TAURI__.core.invoke('native_load_client_preferences')",
  );
  if (
    preferences?.notificationPrompted ||
    (preferences?.notifyWaiting === false && preferences?.notifyDone === false)
  )
    return;
  const permission = await client.screen.evaluate(
    "window.__TAURI__.core.invoke('native_notification_permission')",
  );
  if (permission === "granted") return;
  const prompt = '[data-iori-view="notification-permission"]';
  await client.screen.wait(prompt);
  await client.screen.key("Escape");
  await waitFor(async () => !(await client.screen.visible(prompt)));
}
export async function register(screen, invitation, deviceName) {
  assert.match(invitation, /^iori:\/\/pair\/[A-Z2-7]+$/u);
  // Right after start the Client may not show its first screen yet.
  await waitFor(
    async () =>
      (await screen.visible('[data-iori-action="connect-invitation"]')) ||
      (await screen.visible('[data-iori-action="register-again"]')) ||
      (await screen.visible('[data-iori-field="invitation"]')) ||
      (await screen.visible('[data-iori-view="workspace"]')),
  );
  if (await screen.visible('[data-iori-action="connect-invitation"]'))
    await screen.click('[data-iori-action="connect-invitation"]');
  if (await screen.visible('[data-iori-action="register-again"]'))
    await screen.click('[data-iori-action="register-again"]');
  else if (!(await screen.visible('[data-iori-field="invitation"]'))) {
    await openSettingsSection(screen, "hosts");
    await screen.click('[data-iori-action="register-new-host"]');
  }
  if (await screen.visible('[data-iori-action="connect-invitation"]'))
    await screen.click('[data-iori-action="connect-invitation"]');
  await screen.input('[data-iori-field="invitation"]', invitation);
  await screen.click('[data-iori-action="continue"]');
  await screen.wait('[data-iori-view="confirm-registration"]');
  assert.equal(
    Boolean(await screen.text('[data-iori-value="host-name"]')),
    true,
  );
  await screen.input('[data-iori-field="device-name"]', deviceName);
  await screen.click('[data-iori-action="register"]');
  await waitFor(
    async () => !(await screen.visible('[data-iori-action="register"]')),
  );
  await screen.wait('[data-iori-view="workspace"]');
  await openSettingsSection(screen, "devices");
  await screen.wait('[data-iori-state="connected"]');
  await screen.reveal('[data-iori-state="this-device"]');
  assert.equal(
    await screen.evaluate(
      `Array.from(document.querySelectorAll('[data-iori-row="device"]')).every(row => /に登録|Registered /.test(row.textContent))`,
    ),
    true,
  );
  assert.equal(
    await screen.evaluate(
      `document.querySelector('[data-iori-list="devices"]').textContent.includes(${JSON.stringify(deviceName)})`,
    ),
    true,
  );
}
export async function invite(screen) {
  await openSettingsSection(screen, "devices");
  await screen.click('[data-iori-action="invite"]');
  return waitFor(() => screen.value('[data-iori-field="issued-invitation"]'));
}
export async function rejectUsedInvitation(screen, invitation, deviceName) {
  if (!(await screen.visible('[data-iori-field="invitation"]'))) {
    await openSettingsSection(screen, "hosts");
    await screen.click('[data-iori-action="register-new-host"]');
  }
  await screen.input('[data-iori-field="invitation"]', invitation);
  await screen.click('[data-iori-action="continue"]');
  await screen.wait('[data-iori-view="confirm-registration"]');
  await screen.input('[data-iori-field="device-name"]', deviceName);
  await screen.click('[data-iori-action="register"]');
  await screen.wait('[data-iori-state="error"]');
  assert.equal(
    /招待|invitation/i.test(await screen.text('[data-iori-state="error"]')),
    true,
  );
  assert.equal(await screen.visible('[data-iori-state="connected"]'), false);
  await screen.click('[data-iori-action="back"]');
}
export async function revoke(screen, deviceName) {
  const selector = '[data-iori-action="revoke-device"]';
  await screen.wait(selector);
  const clicked = await screen.evaluate(
    `(()=>{const row=[...document.querySelectorAll('[data-iori-row="device"]')].find(e=>e.querySelector('[data-iori-value="device-name"]').textContent===${JSON.stringify(deviceName)});const b=row?.querySelector(${JSON.stringify(selector)});if(!b)return false;b.scrollIntoView({block:'center'});b.click();return true;})()`,
  );
  assert.equal(clicked, true);
  await screen.wait('[data-iori-action="confirm-revoke"]');
  await screen.click('[data-iori-action="confirm-revoke"]');
}
export async function registrationNotice(screen, deviceName) {
  await screen.wait('[data-iori-state="device-registered"]');
  assert.equal(
    (await screen.text('[data-iori-state="device-registered"]')).includes(
      deviceName,
    ),
    true,
  );
  await screen.wait('[data-iori-action="undo-registration"]');
}

/** Settings, protected registrations, native dialing, and the real CLI all run normally. */
export async function relayConnection({
  clients,
  relay,
  direct,
  cwd,
  record,
  cli,
  observeRoutes,
  restartClients,
  restartHost,
}) {
  let stage = "Relay設定の保存";
  try {
    const savedRelay = (screen, expected) =>
      waitFor(() =>
        screen.evaluate(`(()=>{
    const url=document.querySelector('[data-iori-field="relay-url"]');
    const token=document.querySelector('[data-iori-field="relay-token"]');
    return url?.value===${JSON.stringify(expected?.url ?? "")} && Boolean(token?.value)===${Boolean(expected?.token)};
  })()`),
      );
    const setRelay = async (screen, settings) => {
      await openSettingsSection(screen, "connection");
      await screen.input(
        '[data-iori-field="relay-token"]',
        settings?.token ?? "",
      );
      await screen.input('[data-iori-field="relay-url"]', settings?.url ?? "");
      await screen.evaluate(
        `(()=>{window.__ioriRelayDisconnected=false;const row=document.querySelector('[data-iori-row="connection-status"][data-iori-state]');window.__ioriRelayObserver=new MutationObserver(records=>{if(records.some(record=>record.oldValue==='connected'))window.__ioriRelayDisconnected=true;});window.__ioriRelayObserver.observe(row,{attributes:true,attributeFilter:['data-iori-state'],attributeOldValue:true});})()`,
      );
      await screen.click('[data-iori-field="address"]');
      await screen.click(settingsTab("device"));
      await screen.wait('[data-iori-view="settings-discard-confirmation"]');
      await screen.key("Escape");
      assert.equal(
        await screen.evaluate(
          `(()=>{window.__ioriRelayObserver.disconnect();return window.__ioriRelayDisconnected;})()`,
        ),
        false,
        "Relayの欄から離れただけでは接続を切らない",
      );
      await screen.click('[data-iori-action="save-relay"]');
      await screen.wait('[data-iori-state="relay-saved"]');
      await savedRelay(screen, settings);
      await screen.wait('[data-iori-state="connected"]');
    };
    const screen = clients[0].screen;
    await setRelay(screen, relay);
    stage = "両Clientの設定の受け取り";
    for (const client of clients) {
      await openSettingsSection(client.screen, "connection");
      await savedRelay(client.screen, relay);
      await client.screen.wait('[data-iori-state="connected"]');
    }
    await record(
      relay.token
        ? "トークンを求めるRelayの設定を両Clientへ保存"
        : "Hostの接続からRelayを設定し、登録済みの両Clientへ保存",
    );
    direct.block();
    for (const client of clients) {
      // No direct address is required when Relay is present. The verification
      // firewall also blocks addresses learned from the peer during holepunching.
      const name = client.browser.webdriver ? "Windows" : "Android";
      stage = `${name}: 直接の接続先を空にして保存`;
      await client.screen.input('[data-iori-field="address"]', "");
      await client.screen.click('[data-iori-action="save-address"]');
      stage = `${name}: Relayで接続`;
      await client.screen.wait('[data-iori-state="connected"]');
      stage = `${name}: Relayの経路表示`;
      await waitFor(
        () =>
          client.screen.attribute(
            '[data-iori-state="connection-route"]',
            "data-iori-route",
          ),
        (route) => route === "relay",
      );
      assert.equal(
        await client.screen.attribute(
          '[data-iori-field="relay-token"]',
          "type",
        ),
        "password",
      );
      stage = `${name}: CLIの画面を開いて使用`;
      await cli(client, cwd, Boolean(relay.token));
      await openSettingsSection(client.screen, "connection");
      await record(
        `${client.browser.webdriver ? "Windows" : "Android"}: 直接のアドレス無しでRelay経由の接続・CLIの画面・経路表示`,
      );
    }
    const connectedThroughRelay = async () => {
      for (const client of clients) {
        await openSettingsSection(client.screen, "connection");
        await savedRelay(client.screen, relay);
        await client.screen.wait('[data-iori-state="connected"]');
        await waitFor(
          () =>
            client.screen.attribute(
              '[data-iori-state="connection-route"]',
              "data-iori-route",
            ),
          (route) => route === "relay",
        );
      }
    };
    stage = "Client再起動後のRelay接続";
    await restartClients();
    await connectedThroughRelay();
    await record("両Clientの終了・再起動後、直接を遮断したままRelayで再接続");
    stage = "Host再起動後のRelay接続";
    await observeRoutes?.("before-host-restart");
    await restartHost();
    await connectedThroughRelay();
    await record("Host再起動後、直接を遮断したまま両ClientがRelayで再接続");
    direct.restore();
    stage = "直接への自動切替";
    const startedAt = new Date();
    let routes;
    const changes = [];
    try {
      await waitFor(
        async () => {
          routes = await Promise.all(
            clients.map((client) =>
              client.screen.attribute(
                '[data-iori-state="connection-route"]',
                "data-iori-route",
              ),
            ),
          );
          if (JSON.stringify(routes) !== JSON.stringify(changes.at(-1)?.routes))
            changes.push({ at: new Date().toISOString(), routes });
          return routes;
        },
        (values) => values.every((route) => route === "direct"),
        undefined,
        "直接の経路の観測",
      );
    } catch (error) {
      if (error.message !== "直接の経路の観測が観測期限を超過しました")
        throw error;
    }
    await record("直接への切替の観測", {
      startedAt: startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      elapsedSeconds: (Date.now() - startedAt.getTime()) / 1000,
      changes,
      routes: routes.map((route, index) => ({
        client: clients[index].browser.webdriver ? "Windows" : "Android",
        route,
      })),
    });
    await observeRoutes?.("routes");
    stage = "Relay設定の削除と直接接続への復帰";
    await setRelay(clients[0].screen, undefined);
    for (const client of clients) {
      await savedRelay(client.screen, undefined);
      await client.screen.wait('[data-iori-state="connected"]');
      assert.equal(
        await client.screen.visible('[data-iori-state="connection-route"]'),
        false,
      );
    }
    await record("Relay設定の削除・直接だけの接続へ復帰");
  } catch (error) {
    throw new Error(
      `Relay受入の「${stage}」: ${error instanceof Error ? error.message : "操作を確認できませんでした"}`,
      { cause: error },
    );
  }
}
