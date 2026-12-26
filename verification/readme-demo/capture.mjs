import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { clientTerminal } from "./terminals.mjs";

export async function captureScenes(page, output) {
  const { forbidden } = JSON.parse(
    await readFile(join(homedir(), ".config/iori/publish.json"), "utf8"),
  );
  assert.ok(Array.isArray(forbidden) && forbidden.length);
  await page.evaluate((forbidden) => {
    const observation = {
      frames: 0,
      terminalFrames: 0,
      safe: true,
      missingTerminal: false,
      frame: 0,
    };
    const normalize = (value) => value.toLowerCase().replace(/\s+/gu, "");
    // Read the already mounted Terminal ref. Nothing in React or xterm is
    // replaced or assigned. Unlike the removed web-only fixture property,
    // this reads the actual renderer buffer, including cursor overwrites.
    const renderer = (element) => {
      for (let owner = element; owner; owner = owner.parentElement) {
        const key = Object.keys(owner).find((key) =>
          key.startsWith("__reactFiber$"),
        );
        for (let fiber = key && owner[key]; fiber; fiber = fiber.return) {
          for (
            let hook = fiber.memoizedState;
            hook && typeof hook === "object";
            hook = hook.next
          ) {
            const current = hook.memoizedState?.current;
            if (current?.element === element && current.buffer?.active)
              return current;
          }
        }
      }
    };
    const check = () => {
      let text = document.body.innerText;
      for (const element of document.querySelectorAll("input,textarea"))
        if (element.checkVisibility()) text += "\n" + element.value;
      let terminals = 0;
      for (const element of document.querySelectorAll(
        '[data-iori-view="terminal"][data-iori-displayed="true"] .xterm',
      )) {
        if (!element.checkVisibility()) continue;
        const terminal = renderer(element);
        if (!terminal) {
          observation.missingTerminal = true;
          observation.safe = false;
          continue;
        }
        terminals++;
        const buffer = terminal.buffer.active;
        for (
          let row = buffer.viewportY;
          row < buffer.viewportY + terminal.rows;
          row++
        )
          text += "\n" + (buffer.getLine(row)?.translateToString() ?? "");
      }
      const normalized = normalize(text);
      if (
        forbidden.some(
          (value) => normalize(value) && normalized.includes(normalize(value)),
        )
      )
        observation.safe = false;
      observation.frames++;
      if (terminals) observation.terminalFrames++;
      observation.frame = requestAnimationFrame(check);
    };
    window.__ioriDemoCapture = {
      observation,
      stop() {
        cancelAnimationFrame(observation.frame);
      },
    };
    check();
  }, forbidden);
  const colors = await page.evaluate(() => {
    const token = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = rgb;
      ctx.fillRect(0, 0, 1, 1);
      return (
        "#" +
        Array.from(ctx.getImageData(0, 0, 1, 1).data)
          .slice(0, 3)
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("")
      );
    };
    return {
      background: token("--sidebar"),
      foreground: token("--foreground"),
      fontFamily: getComputedStyle(document.body).fontFamily,
    };
  });
  const scenes = [];
  const clickTargets = {};
  let current;
  let failure;
  let stopping = false;
  let number = 0;
  await mkdir(join(output, "frames"), { recursive: true });
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  let pending = Promise.resolve();
  function saveFrame(scene, png, time, checkpoint) {
    const path = join(
      output,
      "frames",
      `frame-${String(number++).padStart(6, "0")}.png`,
    );
    pending = pending
      .then(async () => {
        await writeFile(path, png);
        const text = (await clientTerminal(page)).text;
        if (checkpoint) scene.checkpoints[checkpoint] = scene.frames.length;
        scene.frames.push({ path, time, text });
      })
      .catch((error) => {
        failure = error;
      });
    return pending;
  }
  session.on("Page.screencastFrame", (frame) => {
    if (stopping) return;
    if (current)
      saveFrame(
        current,
        Buffer.from(frame.data, "base64"),
        frame.metadata.timestamp ? frame.metadata.timestamp * 1000 : Date.now(),
      );
    pending = pending
      .then(() =>
        stopping
          ? undefined
          : session.send("Page.screencastFrameAck", {
              sessionId: frame.sessionId,
            }),
      )
      .catch((error) => {
        if (!stopping) failure = error;
      });
  });
  // A static page may not emit a compositor frame at a cut. Save that
  // precise state so both sides of each interaction are always available.
  async function checkpoint(name) {
    const png = await page.screenshot({ scale: "device", type: "png" });
    await saveFrame(current, png, Date.now(), name);
    assert.ifError(failure);
  }
  // Record actual compositor frames at physical DPR 2. Acknowledging after
  // persistence provides back pressure without repeated PNG screenshots.
  const viewport = page.viewportSize();
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  await session.send("Page.startScreencast", {
    format: "png",
    maxWidth: viewport.width * dpr,
    maxHeight: viewport.height * dpr,
    everyNthFrame: 1,
  });
  return {
    checkpoint,
    /** @param {{x:number,y:number}|null} [position] */
    async click(name, locator, position = null) {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      assert.ok(box, `Missing target: ${name}`);
      const { x, y } = position ?? { x: box.width / 2, y: box.height / 2 };
      clickTargets[name] = [box.x + x, box.y + y];
      await checkpoint(`click-${name}`);
      await locator.click({ position: { x, y } });
    },
    async scene(name, body) {
      assert.ifError(failure);
      const scene = { name, frames: [], checkpoints: {} };
      scenes.push(scene);
      current = scene;
      try {
        await body();
      } finally {
        current = undefined;
        await pending;
      }
      assert.ok(scene.frames.length, `Scene ${name} has no frames`);
      assert.ifError(failure);
    },
    // Editorial screen time, not a test wait or an operation timeout.
    hold: (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)),
    async finish() {
      stopping = true;
      await session.send("Page.stopScreencast").catch(() => {});
      await pending;
      await session.detach().catch(() => {});
      const privacy = await page.evaluate(() => {
        const capture = window.__ioriDemoCapture;
        capture.stop();
        return capture.observation;
      });
      const manifest = {
        scenes,
        clickTargets,
        colors,
        privacy: {
          ...privacy,
          safe: privacy.safe && privacy.terminalFrames > 0 && !failure,
          forbiddenValues: forbidden.length,
          method:
            "Visible DOM, input values and actual xterm renderer viewport on every animation frame",
        },
      };
      await writeFile(
        join(output, "capture.json"),
        JSON.stringify(manifest, null, 2) + "\n",
      );
      assert.ifError(failure);
      assert.equal(
        privacy.safe,
        true,
        "公開禁止の値、または読み取れないTerminalがあります（値は記録しません）",
      );
      assert.ok(privacy.terminalFrames > 0);
      return manifest;
    },
  };
}
