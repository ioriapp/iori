import { readFileSync } from "node:fs";
import type { IPty } from "node-pty";

function linuxProcess(pid: number) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // comm may contain spaces, newlines and closing parentheses.
    const end = stat.lastIndexOf(")");
    if (end < 0) return;
    const fields = stat.slice(end + 2).split(" ");
    const [state, parent, group, session] = fields;
    const start = fields[19];
    if (!start || state === "Z" || state === "X") return;
    return {
      parent: Number(parent),
      group: Number(group),
      session: Number(session),
      start,
    };
  } catch {
    return;
  }
}

export function capturePtyIdentity(pid: number) {
  if (
    process.platform !== "linux" ||
    !Number.isInteger(pid) ||
    pid <= 1 ||
    pid === process.pid
  )
    return;
  const child = linuxProcess(pid);
  // forkpty can return to the parent before login_tty calls setsid in the
  // child. Its parent and start time are already stable across setsid/exec.
  if (child?.parent === process.pid) return { pid, start: child.start };
}

type PtyIdentity = ReturnType<typeof capturePtyIdentity>;

function ownsPty(pid: number, identity: PtyIdentity) {
  if (process.platform !== "linux" || identity?.pid !== pid) return false;
  const child = linuxProcess(pid);
  return (
    child?.parent === process.pid &&
    child.start === identity.start &&
    child.group === pid &&
    child.session === pid
  );
}

export function signalPty(
  pid: number,
  identity: PtyIdentity,
  signal: "SIGTERM" | "SIGKILL",
) {
  if (!ownsPty(pid, identity)) return false;
  try {
    // A session leader cannot change groups. This includes the leader once.
    return process.kill(-pid, signal);
  } catch {
    // The group may already have disappeared between stat and kill.
    return false;
  }
}

async function waitForExit(exited: Promise<void>, graceMs: number) {
  const grace = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => grace.resolve(false), graceMs).unref();
  try {
    return await Promise.race([exited.then(() => true), grace.promise]);
  } finally {
    clearTimeout(timer);
  }
}

type PtyWithUnixInternals = IPty & {
  _close?: () => void;
  _socket?: { destroy?: () => void };
  _writeStream?: { dispose?: () => void };
};

export function closePtyMaster(terminal: IPty) {
  // Mirror node-pty 1.1's UnixTerminal.destroy without its deferred SIGHUP:
  // by the time the socket closes, the PID may have been reused.
  const internal = terminal as PtyWithUnixInternals;
  for (const close of [
    () => internal._close?.(),
    () => internal._socket?.destroy?.(),
    () => internal._writeStream?.dispose?.(),
  ]) {
    try {
      close();
    } catch {
      // Still release the remaining resources if one is already closed.
    }
  }
}

type PtyWithWindowsInternals = IPty & {
  _pty?: unknown;
  _agent?: {
    _ptyNative?: {
      terminateJob?: (ptyId: number, shellPid: number) => boolean;
    };
  };
};

export async function killPty(
  terminal: IPty,
  identity: PtyIdentity,
  exited: Promise<void>,
) {
  if (process.platform === "linux") {
    // Give commands time to save on either SIGHUP or SIGTERM.
    if (ownsPty(terminal.pid, identity)) terminal.kill();
    if (await waitForExit(exited, 1500)) return;
    signalPty(terminal.pid, identity, "SIGTERM");
    if (await waitForExit(exited, 3500)) return;
    signalPty(terminal.pid, identity, "SIGKILL");
    // Allow for node-pty's 200ms socket drain after waitpid and scheduling delays.
    await waitForExit(exited, 1000);
    return;
  }
  if (process.platform === "win32") {
    const internal = terminal as PtyWithWindowsInternals;
    const ptyId = internal._pty;
    const terminateJob = internal._agent?._ptyNative?.terminateJob;
    if (
      typeof terminateJob === "function" &&
      typeof ptyId === "number" &&
      Number.isInteger(ptyId) &&
      Number.isInteger(terminal.pid) &&
      terminal.pid > 0
    ) {
      try {
        // The native API checks that this pty id still owns the supplied shell pid.
        // False or unavailable means node-pty's normal kill path remains the fallback.
        terminateJob.call(internal._agent?._ptyNative, ptyId, terminal.pid);
      } catch {
        // Preserve node-pty's ordinary handle and console cleanup below.
      }
    }
  }
  terminal.kill();
  await exited;
}
