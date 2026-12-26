import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const ffmpeg = (...args) =>
  exec("ffmpeg", ["-loglevel", "error", "-y", ...args]);
const titles = [
  "Request",
  "Codex implements",
  "Claude Code reviews",
  "Orchestrator accepts both",
  "Try dark mode",
];
const maxBytes = 8.5 * 1024 ** 2;

// The source is the 48px Adwaita arrow (DPR 2). Xcursor stores premultiplied
// BGRA. Invert the arrow and convert to straight alpha for ffmpeg's overlay.
async function pointer(directory) {
  const native = await readFile("/usr/share/icons/Adwaita/cursors/default");
  for (let i = 0; i < native.readUInt32LE(12); i++) {
    const entry = 16 + 12 * i;
    if (
      native.readUInt32LE(entry) !== 0xfffd0002 ||
      native.readUInt32LE(entry + 4) !== 48
    )
      continue;
    const offset = native.readUInt32LE(entry + 8);
    const width = native.readUInt32LE(offset + 16);
    const height = native.readUInt32LE(offset + 20);
    const pixels = native.subarray(
      offset + 36,
      offset + 36 + width * height * 4,
    );
    for (let p = 0; p < pixels.length; p += 4) {
      const alpha = pixels[p + 3];
      if (alpha)
        for (let c = 0; c < 3; c++)
          pixels[p + c] = Math.round((255 * (alpha - pixels[p + c])) / alpha);
    }
    const path = join(directory, "pointer.bgra");
    await writeFile(path, pixels);
    return {
      path,
      width,
      height,
      xhot: native.readUInt32LE(offset + 24),
      yhot: native.readUInt32LE(offset + 28),
    };
  }
  throw new Error("The installed Adwaita cursor has no DPR 2 arrow");
}

// Score changes only to choose the start of one continuous shot. Keep the
// full interval between changes, including cursor blinks and status animation.
function workStart(source, span) {
  const seen = new Set();
  let handoff = false;
  const scores = source.map(({ text = "" }, index) => {
    const lines = text
      .split("\n")
      .map((line) => line.trim().replace(/\d+/g, "#"))
      .filter(
        (line) =>
          /[a-z]{3}/i.test(line) &&
          !/esc to interrupt|tokens? left|thought for/i.test(line),
      );
    const added = lines.filter((line) => !seen.has(line));
    for (const line of added) seen.add(line);
    // Prefer the command that advances the team even when the CLI wraps it.
    const hasCommand = /iori(delegate|report|finish)/i.test(
      text.replace(/\s/g, ""),
    );
    const newCommand = hasCommand && !handoff;
    handoff ||= hasCommand;
    if (!index) return 0;
    const relevant = added.some((line) =>
      /App\.jsx|style\.css|npm run build|vite|git diff|iori (plan|delegate|report|finish)|dark mode/i.test(
        line,
      ),
    );
    return (
      added.length +
      (relevant ? lines.length : 0) +
      (newCommand ? lines.length : 0)
    );
  });
  let start = source[0].time;
  let best = -1;
  let score = 0;
  let right = 0;
  const latest = Math.max(start, source.at(-1).time - span);
  for (const [left, frame] of source.entries()) {
    const time = Math.min(frame.time, latest);
    while (right < source.length && source[right].time < time + span)
      score += scores[right++];
    if (score >= best) {
      start = time;
      best = score;
    }
    if (time === latest) break;
    score -= scores[left];
  }
  return start;
}

function edit(capture, fps) {
  const frames = [];
  const scenes = [];
  const interactions = [];
  let scene, step;
  let cursor = [550, 620];
  const ticks = (seconds) => Math.round(seconds * fps);
  const ms = () => Math.round((frames.length * 1000) / fps);

  // Screenshots and compositor frames can arrive out of timestamp order.
  // Bound each shot by checkpoint indices before sorting to avoid crossing
  // a click or keypress. Preserve original indices in the exported timeline.
  function range(first, last) {
    return scene.frames
      .slice(first, last + 1)
      .map((frame, i) => ({ ...frame, index: first + i }))
      .sort((a, b) => a.time - b.time);
  }
  function play(source, start, seconds, rate, decorate) {
    let nearest = 0;
    const count = ticks(seconds);
    for (let i = 0; i < count; i++) {
      const time = start + (i * 1000 * rate) / fps;
      while (
        nearest + 1 < source.length &&
        Math.abs(source[nearest + 1].time - time) <=
          Math.abs(source[nearest].time - time)
      )
        nearest++;
      frames.push({
        step,
        sourceScene: capture.scenes.indexOf(scene) + 1,
        index: source[nearest].index,
        start: ms(),
        cursor,
        pressed: false,
        ...decorate(i, count),
      });
    }
  }
  function hold(name, seconds, still) {
    const first = scene.checkpoints[name];
    const next = Object.values(scene.checkpoints).find(
      (index) => index > first,
    );
    const source = range(first, (next ?? scene.frames.length) - 1);
    play(source, scene.frames[first].time, seconds, 1, (i) => ({
      still: i === 0 ? still : undefined,
    }));
  }
  function work(from, to, seconds, rate) {
    const source = range(scene.checkpoints[from], scene.checkpoints[to]);
    // Start after the initial CLI delivery message has scrolled away.
    const delivery = source.findLastIndex(({ text = "" }) =>
      /withyourfile-readingtool|followthedelegatedrequest|team-deliveries/i.test(
        text.replace(/\s/g, ""),
      ),
    );
    const visible = source.slice(Math.min(delivery + 1, source.length - 1));
    const start = workStart(visible, seconds * rate * 1000);
    play(visible, start, seconds, rate, (i, count) => ({
      still:
        i === Math.floor(count / 2) && (step === 2 || step === 3)
          ? scene.name
          : undefined,
    }));
  }
  function begin(number, click) {
    scene = capture.scenes[number - 1];
    if (click) move(click);
    step = number;
    scenes.push({
      name: scene.name,
      start: ms(),
      title: number + "/5  " + titles[number - 1],
    });
  }
  function move(id) {
    const target = capture.clickTargets[id];
    const last = scene.checkpoints["click-" + id];
    const first =
      Object.values(scene.checkpoints).findLast((index) => index < last) ?? 0;
    const source = range(first, last);
    const start = ms();
    const motion = ticks(0.28);
    play(
      source,
      // The click screenshot includes any scroll needed to reveal the target.
      scene.frames[last].time - (motion * 1000) / fps,
      0.45,
      1,
      (i) => {
        const t = Math.min(1, i / motion);
        return {
          cursor:
            i >= motion
              ? target
              : target.map((end, axis) =>
                  Math.round(
                    cursor[axis] + (end - cursor[axis]) * t * t * (3 - 2 * t),
                  ),
                ),
          pressed: i >= motion && i < motion + ticks(0.1),
          still: i === motion ? "click-" + id + "-before" : undefined,
        };
      },
    );
    cursor = target;
    interactions.push({ id, target, start, end: ms(), after: frames.length });
  }

  begin(1);
  hold("typed", 1.2, scene.name);
  work("sent", "delegated", 3, 1.25);
  hold("delegated", 0.4);
  begin(2, "worker");
  work("worker-active", "worker-reported", 4, 1.5);
  hold("worker-reported", 0.5);
  begin(3, "reviewer");
  work("reviewer-active", "reviewer-reported", 3.8, 1.5);
  hold("reviewer-reported", 0.3);
  begin(4, "orchestrator");
  work("parent-active", "accepted", 1.8, 1.25);
  hold("accepted", 0.4);
  move("finished");
  hold("board-done", 2, scene.name);
  begin(5, "preview");
  hold("preview-before", 1.1);
  move("toggle");
  hold("preview-dark", 2, scene.name);
  return {
    fps,
    duration: ms() / 1000,
    timeUnit: "ms",
    scenes,
    interactions,
    frames,
  };
}

async function composite(input, output, title, colors, arrow, frame, width) {
  const scale = frame.pressed ? 0.87 : 1;
  const x = Math.round(frame.cursor[0] * 2 - arrow.xhot * scale);
  const y = 88 + Math.round(frame.cursor[1] * 2 - arrow.yhot * scale);
  const label = (text, size, left, opacity) =>
    `drawtext=font='DejaVu Sans\\:style=Bold':text='${text}':fontsize=${size}:fontcolor=${colors.foreground}@${opacity}:x=${left}:y=(86-text_h)/2`;
  const band = [
    "format=rgba",
    `pad=iw:ih+88:0:88:${colors.background}`,
    `drawbox=x=0:y=86:w=iw:h=2:t=fill:c=${colors.foreground}@0.16`,
    label(title, 36, 40, 1),
    ...titles.map((_, i) =>
      label("●", 18, "w-" + (178 - 32 * i), i === frame.step - 1 ? 0.94 : 0.26),
    ),
  ];
  // Preserve RGB through compositing and scaling. No video intermediates.
  const filter = [
    `[0:v]${band.join(",")}[screen]`,
    `[1:v]scale=iw*${scale}:ih*${scale}:flags=lanczos,format=rgba[arrow]`,
    `[screen][arrow]overlay=${x}:${y}:format=rgb,format=gbrp,scale=${width}:-2:flags=lanczos,format=rgb24`,
  ];
  await ffmpeg(
    "-filter_complex_threads",
    "1",
    "-i",
    input,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "bgra",
    "-s",
    `${arrow.width}x${arrow.height}`,
    "-i",
    arrow.path,
    "-filter_complex",
    filter.join(";"),
    "-frames:v",
    "1",
    "-compression_level",
    "1",
    output,
  );
}

async function encode(output, directory, capture, arrow, width, fps, quality) {
  const timeline = edit(capture, fps);
  const pending = timeline.frames.entries();
  async function worker() {
    for (const [i, frame] of pending) {
      const scene = capture.scenes[frame.sourceScene - 1];
      const { path } = scene.frames[frame.index];
      await composite(
        resolve(output, path),
        join(directory, i + ".png"),
        timeline.scenes[frame.step - 1].title,
        capture.colors,
        arrow,
        frame,
        width,
      );
    }
  }
  const workers = Array.from({ length: 8 }, worker);
  try {
    await Promise.all(workers);
  } finally {
    // Finish outstanding writes before removing the temporary directory.
    await Promise.allSettled(workers);
  }
  const path = join(directory, "animation.webp");
  await ffmpeg(
    "-framerate",
    String(fps),
    "-i",
    join(directory, "%d.png"),
    "-frames:v",
    String(timeline.frames.length),
    "-c:v",
    "libwebp_anim",
    "-pix_fmt",
    "bgra",
    "-lossless",
    quality ? "0" : "1",
    "-compression_level",
    "6",
    ...(quality ? ["-quality", String(quality)] : []),
    "-loop",
    "0",
    path,
  );
  // libwebp merges identical frames and estimates a final delay. Report the
  // actual ANMF durations (24-bit milliseconds), including that last hold.
  const webp = await readFile(path);
  let duration = 0;
  let frameCount = 0;
  for (let pos = 12; pos < webp.length;) {
    const size = webp.readUInt32LE(pos + 4);
    if (webp.toString("ascii", pos, pos + 4) === "ANMF") {
      duration += webp.readUIntLE(pos + 20, 3);
      frameCount++;
    }
    pos += 8 + size + (size % 2);
  }
  timeline.frameCount = frameCount;
  timeline.duration = duration / 1000;
  return { timeline, path, bytes: webp.length };
}

export async function render(output) {
  const capture = JSON.parse(
    await readFile(join(output, "capture.json"), "utf8"),
  );
  assert.equal(
    capture.privacy.safe,
    true,
    "Only privacy-checked recordings can be rendered",
  );
  assert.equal(capture.scenes.length, titles.length);
  const directory = await mkdtemp(join(output, ".render-"));
  try {
    const arrow = await pointer(directory);
    const attempts = [];
    for (const [width, fps, quality] of [
      [1440, 24],
      [1440, 20],
      [1440, 24, 92],
      [1360, 24, 90],
      [1280, 20, 88],
    ]) {
      const { timeline, path, bytes } = await encode(
        output,
        directory,
        capture,
        arrow,
        width,
        fps,
        quality,
      );
      attempts.push({ width, fps, lossless: !quality, quality, bytes });
      if (bytes > maxBytes) continue;
      const stills = join(output, "stills");
      await mkdir(stills, { recursive: true });
      const save = (name, index) =>
        copyFile(join(directory, index + ".png"), join(stills, name + ".png"));
      for (const [i, frame] of timeline.frames.entries()) {
        if (frame.still) await save(frame.still, i);
      }
      for (const { id, after } of timeline.interactions)
        await save("click-" + id + "-after", after);
      const file = join(output, "team-workflow-dark.webp");
      await rename(path, file);
      await writeFile(
        join(output, "timeline.json"),
        JSON.stringify(
          { ...timeline, width, lossless: !quality, quality, bytes, attempts },
          null,
          2,
        ) + "\n",
      );
      console.log(
        `${file} (${width}px, ${fps} fps, ${quality ? "q=" + quality : "lossless"}, ${timeline.frames.length} samples, ${timeline.frameCount} WebP frames, ${(bytes / 1024 ** 2).toFixed(2)} MiB, ${timeline.duration} s)`,
      );
      return file;
    }
    throw new Error("WebP exceeds 8.5 MiB: " + JSON.stringify(attempts));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
