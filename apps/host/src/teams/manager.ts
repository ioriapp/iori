import { saveTerminalScreen } from "../store/final-screens.ts";
import {
  RemoveCommandError,
  runWorktreeRemoveCommand,
} from "../worktree-remove-command.ts";
import { creationOrder } from "@iori/protocol";
import { discoverRepository, hasHead } from "../git-reading.ts";
import {
  inventory,
  worktreeSetup,
  worktreeOptions,
} from "../worktree-creation.ts";
import type { WorktreeSetup } from "../store.ts";
import { randomUUID } from "node:crypto";

import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  type CliStatus,
  type TerminalPendingNotificationKind,
  type RecordsFilter,
  childTeamText,
  parentHandoffText,
  parentTeamText,
  teamCheckInNotice,
  teamBackgroundWakeNotice,
  defaultBackgroundWakeMinutes,
  teamNotice,
  teamPendingUpdatesNotice,
  teamPlanReminder,
  teamStallNotice,
  updateTeamCommandLocation,
  type Candidate,
  type ChildSummary,
  type ConversationPlan,
  type Event,
  type Response,
  type Team,
  type TeamHandoffResult,
  type TeamParamsByMethod,
  type TeamStallReason,
  type TerminalCreatedResult,
} from "@iori/protocol";
import type { HostStore, StoreContext } from "../store.ts";
import { failure, succeeded } from "../store/connection.ts";
import { cliDefinitions } from "../cli/definitions.ts";
import type { HookState } from "../cli/hooks.ts";
import {
  TerminalManager,
  type TeamTerminalOptions,
} from "../terminal/manager.ts";
import { collectGit } from "../git-process.ts";
import { copyDeliveryFile } from "../fs/delivery-file.ts";
import { teamRequestPrompt, writeTeamRules } from "../cli/team-rules.ts";
import { worktreeContextText } from "../cli/worktree-context.ts";
import {
  childAfterExit,
  childHasEnded,
  responseAfterCliState,
  childAfterStart,
  needsResume,
} from "./child-lifecycle.ts";
import { TeamQueries } from "./queries.ts";
import { applyPlanCommand, planSummaryChanged, startPlanTask } from "./plan.ts";
import {
  assignmentRole,
  chooseCandidate,
  roleCandidates,
} from "./assignment.ts";
import { PendingCliStates } from "./pending-cli-states.ts";
import {
  assignedCandidate,
  launchCandidate,
  sameAssignment,
  type AssignedCandidate,
  type TeamChild,
  type TeamConversation,
  type TeamTask,
} from "./records.ts";
import type { TeamCommand } from "./commands.ts";
import type { NewTaskEvent } from "./events-store.ts";
import {
  assignmentText,
  deliveryMessage,
  messageFiles,
  predecessor,
  readMessages,
} from "./task-messages.ts";
import {
  commandKey,
  type Caller,
  type CommandResult,
} from "./local-command.ts";
import {
  NO_COMMITS_FOR_NEW_WORKTREE,
  childWorktree,
  isResidualChildWorktree,
  removeChildWorktree,
  worktreeChanges,
} from "./worktrees.ts";
import {
  recordWorktreeAccepted,
  worktreeDirectory,
} from "../worktree-state.ts";
import { stopWatchingPath } from "../directory-watch.ts";
import { removeRemainingWorktreeFolder } from "../worktree-residual.ts";

const ok = (text: string, data?: unknown): CommandResult => ({
  ok: true,
  text,
  ...(data === undefined ? {} : { data }),
});

function defaultHandoffCandidate(team: Team, conversation: TeamConversation) {
  return team.parent.cli ? team.parent : conversation.parent;
}

const interruptKeys = {
  esc: { sequence: "\u001b", keyName: "escape" },
  "ctrl-c": { sequence: "\u0003", keyName: "ctrl-c" },
  "double-esc": { sequence: "\u001b\u001b", keyName: "escape escape" },
  "separate-esc": { sequence: "\u001b", keyName: "escape escape" },
};
async function worktreeHead(cwd: string) {
  const [branch, head] = await Promise.all(
    [
      ["symbolic-ref", "--quiet", "--short", "HEAD"],
      ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
    ].map(async (args) => {
      const { stdout } = await collectGit(cwd, args, undefined, [0, 1]);
      return stdout.toString("utf8").trim() || undefined;
    }),
  );
  return { branch, head };
}
const DEFAULT_CHECK_MINUTE_MS = 60_000;
const DEFAULT_CHECK_POLL_MS = 5_000;

function checkInTiming(): { minuteMs: number; pollMs: number } {
  const raw = process.env.IORI_TEST_CHECK_MINUTE_MS;
  const parsed = raw ? Number(raw) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      minuteMs: DEFAULT_CHECK_MINUTE_MS,
      pollMs: DEFAULT_CHECK_POLL_MS,
    };
  }
  return {
    minuteMs: parsed,
    pollMs: Math.max(
      15,
      Math.min(DEFAULT_CHECK_POLL_MS, Math.floor((parsed * 15) / 4)),
    ),
  };
}

export class TeamManager {
  readonly #conversations = new Map<string, TeamConversation>();
  readonly #children = new Map<string, TeamChild>();
  readonly #conversationChildren = new Map<string, Set<string>>();
  readonly #worktreeChildren = new Map<string, Set<string>>();
  readonly #terminalChildren = new Map<string, TeamChild>();
  readonly #tasks = new Map<string, TeamTask>();
  readonly #storedChildren = new Map<string, string>();
  readonly #publishedChildren = new Map<string, string>();
  readonly #queries: TeamQueries;
  readonly #gitReadings = new Map<
    string,
    Promise<import("@iori/protocol").Changes>
  >();
  readonly #deliveryDirectories = new Map<string, string>();
  readonly #closing = new Set<string>();
  readonly #closingChildren = new Set<string>();
  readonly #removingWorktrees = new Set<string>();
  readonly #handoffs = new Map<string, (() => void)[]>();
  readonly #serials = new Map<string, Promise<void>>();
  #allocation = Promise.resolve();
  readonly #startups = new Map<TeamChild, Promise<void>>();
  readonly #creatingTerminals = new Set<TeamChild>();
  readonly #pendingCliStates = new PendingCliStates<HookState>();
  // Allocation runs before delegate can report its result to the caller.
  readonly #delegating = new Set<string>();
  readonly #workStarted = new Map<string, number>();
  readonly #cliFailures = new Set<string>();
  readonly #cliStates = new Map<string, CliStatus["state"]>();
  readonly #notifiedStalls = new Map<string, number>();
  readonly #checkIns = new Map<string, { minutes: number; at: number }>();
  readonly #checkBaselines = new Map<string, number>();
  readonly #planRevisions = new Map<string, number>();
  readonly #lastNotice = new Map<string, { at: number; revision: number }>();
  #storageTimer?: NodeJS.Timeout;
  #cleaning?: Promise<void>;
  #checkTimer: NodeJS.Timeout | undefined;
  readonly #backgroundWakes = new Map<
    string,
    { since: number; sentAt: number; pending: boolean }
  >();
  #draining = false;
  #drainRequested = false;
  #closed = false;
  readonly store: HostStore;
  readonly terminals: TerminalManager;
  readonly root: string;
  readonly publish: (event: Event) => void;
  private constructor(
    store: HostStore,
    terminals: TerminalManager,
    root: string,
    publish: (event: Event) => void,
  ) {
    this.publish = publish;
    this.store = store;
    this.terminals = terminals;
    this.root = root;
    this.#queries = new TeamQueries({
      store,
      terminals,
      conversations: this.#conversations,
      children: this.#children,
      tasks: this.#tasks,
      conversationChildren: this.#conversationChildren,
      workStarted: this.#workStarted,
      replyState: (child) => this.#replyState(child),
    });
    for (const c of store.teamConversations()) this.#conversations.set(c.id, c);
    for (const c of store.teamChildren()) {
      this.#children.set(c.id, c);
      this.#storedChildren.set(c.id, JSON.stringify(c));
      this.#indexChild(c);
      // Only a fresh observation can start an interval after Host downtime.
      const state = c.terminalId
        ? terminals.summary(c.terminalId)?.cliStatus?.state
        : undefined;
      if (state) this.#cliStates.set(c.id, state);
      if (
        c.state === "failed" &&
        c.terminalId &&
        terminals.summary(c.terminalId)?.cliStatus?.outcome === "failure"
      )
        this.#cliFailures.add(c.id);
      if (c.workMs !== undefined && this.#isWorking(c))
        this.#workStarted.set(c.id, Date.now());
    }
    for (const task of store.teamTasks()) {
      // Earlier saved tasks had no explicit active revision pointer.
      task.currentChild ??= [...this.#children.values()]
        .filter((child) => child.task === task.id)
        .sort((a, b) => a.createdAt - b.createdAt)
        .at(-1)?.id;
      this.#tasks.set(task.id, task);
    }
  }
  #registerCommands() {
    const { terminals } = this;
    terminals.onTeamCommand = (caller, command, commandSessionId) => {
      const child = caller.child
        ? this.#children.get(caller.child)
        : "child" in command && command.child
          ? this.#children.get(command.child)
          : undefined;
      const key =
        child?.conversation === caller.conversation
          ? child.id
          : caller.conversation;
      // A resumed child reuses its IDs but has a new command route and directory.
      const session = this.#deliveryDirectories.get(commandKey(caller));
      const execute = () =>
        this.#execute(caller, command, session, commandSessionId);
      // Startup can register a Terminal after the finish command arrives.
      // Let it complete outside the child queue used for replaying CLI hooks.
      if (command.kind === "finish" && child && key === child.id) {
        const startup = this.#startups.get(child);
        if (startup) return startup.then(() => this.#run(execute, key));
      }
      return this.#run(execute, key);
    };
    terminals.onTeamTerminal = (caller) => {
      if (caller.child) return this.#children.get(caller.child)?.terminalId;
      const parent = this.#conversations.get(caller.conversation);
      return parent?.parentRouteId === caller.parentRouteId
        ? parent?.terminalId
        : undefined;
    };
    terminals.onPreviousParentRemoved = (id) => {
      const conversation = this.#conversations.get(id);
      if (conversation) delete conversation.previousParentTerminalId;
    };
  }
  #eventsChanged(
    taskId: string,
    conversationId = this.#tasks.get(taskId)!.conversation,
  ) {
    this.publish({
      type: "teams.task.events.changed",
      conversationId,
      taskId,
      revision: this.store.taskEventRevision(taskId),
    });
  }
  #cleanupStorage(recover = false) {
    return (this.#cleaning ??= (async () => {
      try {
        const result = await (recover
          ? this.store.resumeStorageJobs()
          : this.store.cleanupStorage());
        if (result.deletedTasks)
          this.publish({ type: "teams.storage.changed" });
      } catch {
        console.warn("iori-host team storage cleanup failed");
      } finally {
        this.#cleaning = undefined;
      }
    })());
  }
  static async create(
    store: HostStore,
    terminals: TerminalManager,
    root: string,
    publish: (event: Event) => void = () => {},
  ): Promise<TeamManager> {
    await store.migrateLegacyRecords();
    const manager = new TeamManager(store, terminals, root, publish);
    store.setStorageProtection((id) => {
      const parent = manager.#conversations.get(id);
      return (
        !parent ||
        manager.#closing.has(id) ||
        manager.#handoffs.has(id) ||
        !!store.terminalSummary(parent.terminalId) ||
        manager
          .#conversationMembers(id)
          .some(
            (child) =>
              manager.#startups.has(child) ||
              !childHasEnded(child.state) ||
              !!child.pendingWorktree ||
              !!child.resumeFile ||
              !!(child.terminalId && store.terminalSummary(child.terminalId)),
          )
      );
    });
    store.onStorageDeleted((ids) => {
      for (const id of ids) manager.#eventsChanged(id);
    });
    await manager.#cleanupStorage(true);
    await manager.#cleanupStorage();
    manager.#registerCommands();
    for (const child of manager.#children.values()) {
      if (!child.pendingWorktree) continue;
      if (child.state === "waiting") {
        child.state = "stopped";
        child.stoppedBy = "host_restart";
        delete child.capacityReasons;
      }
      await manager.#recoverChildWorktree(child);
      manager.#saveChild(child);
    }
    terminals.onRestoreTeamTerminals = (id) => manager.#restoreTerminals(id);
    await manager.#restoreTerminals();
    if (!terminals.continuedTerminals) manager.#markLostTerminals();
    terminals.onTerminalsLost = () => {
      manager.#markLostTerminals();
      manager.conditionsChanged();
    };
    terminals.onCliExit = (id, reason) => {
      const childKey = manager.#terminalChildren.get(id)?.id ?? id;
      return manager
        .#run(async () => {
          const child = manager.#terminalChildren.get(id);
          if (child && child.startedAt !== undefined) {
            await manager.#measureChild(child);
            manager.#elapsed(child);
            manager.#dispose(child.id, false);
            manager.#saveChild(child);
          }
          const transition = child && childAfterExit(child.state, reason);
          if (child && transition) {
            Object.assign(child, transition);
            if (transition.state === "failed")
              await manager.#notice(child, "failed");
            manager.#dispose(child.id, false);
            manager.#saveChild(child);
          }
          if (!child) {
            const parent = [...manager.#conversations.values()].find(
              (c) => c.terminalId === id,
            );
            if (parent && !manager.#handoffs.has(parent.id)) {
              for (const queued of manager.#children.values()) {
                if (
                  queued.conversation !== parent.id ||
                  queued.state !== "waiting"
                )
                  continue;
                queued.state = "stopped";
                queued.stoppedBy = "parent_exit";
                delete queued.waiting;
                delete queued.capacityReasons;
                manager.#cancelUnresumable(queued);
                manager.#saveChild(queued);
              }
            }
          }
          manager.conditionsChanged();
        }, childKey)
        .catch(() => {
          console.error("Team CLI notification failed");
        });
    };
    terminals.onCliState = (id, state) => {
      const registered = manager.#terminalChildren.get(id);
      // Capture before choosing a serial key: registration changes it to child ID.
      if (!registered && manager.#creatingTerminals.size) {
        const conversationId = manager.terminals.summary(id)?.teamConversation;
        const parent =
          conversationId && manager.#conversations.get(conversationId);
        if (parent && parent.terminalId !== id) {
          manager.#pendingCliStates.add(id, state);
          return;
        }
      }
      const childKey = registered?.id ?? id;
      return manager
        .#run(async () => {
          const child = manager.#terminalChildren.get(id);
          if (!child) {
            const conversation = [...manager.#conversations.values()].find(
              (entry) => entry.terminalId === id,
            );
            if (conversation && state.state === "active") {
              conversation.lastActiveAt = Date.now();
              manager.store.putTeamConversation(conversation);
            }
            return;
          }
          await manager.#applyCliState(child, state);
        }, childKey)
        .catch(() => {
          console.error("Team CLI notification failed");
        });
    };
    terminals.onSetupFailed = (id, exitCode) =>
      manager.#run(
        async () => {
          const child = manager.#terminalChildren.get(id);
          if (!child || childHasEnded(child.state)) return;
          child.state = "failed";
          child.failure = `Setup command failed (exit ${exitCode})`;
          delete child.capacityReasons;
          manager.#elapsed(child);
          manager.#dispose(child.id);
          manager.#saveChild(child);
          await manager.#notice(child, "failed");
          manager.conditionsChanged();
        },
        manager.#terminalChildren.get(id)?.id ?? id,
      );
    terminals.onCliInput = (id) => {
      const child = manager.#terminalChildren.get(id);
      if (child) {
        manager.#notifiedStalls.delete(child.id);
        if (!child.userInput || child.parentResponse !== undefined) {
          delete child.parentResponse;
          child.userInput = true;
          manager.#saveChild(child);
        }
      }
    };
    terminals.onCliStallCleared = (id) => {
      const child = manager.#terminalChildren.get(id);
      if (!child) return;
      manager.#notifiedStalls.delete(child.id);
      // A check-in counts time without a report or a stall notice.
      if (manager.#checkBaselines.has(child.id))
        manager.#checkBaselines.set(child.id, Date.now());
    };
    terminals.onCliStalled = (stalled) => {
      const byConversation = new Map<
        string,
        {
          child: TeamChild;
          since: number;
          role?: string;
          title: string;
          childId: string;
          reason: TeamStallReason;
        }[]
      >();
      for (const item of stalled) {
        const child = manager.#terminalChildren.get(item.id);
        if (!child || ["finished", "stopped"].includes(child.state)) continue;
        const current = manager.terminals.summary(item.id)?.cliStatus;
        if (current?.state !== "active" || current.stalledSince !== item.since)
          continue;
        if (manager.#notifiedStalls.get(child.id) === item.since) continue;
        manager.#notifiedStalls.set(child.id, item.since);
        if (manager.#checkBaselines.has(child.id))
          manager.#checkBaselines.set(child.id, item.since);
        let group = byConversation.get(child.conversation);
        if (!group) {
          group = [];
          byConversation.set(child.conversation, group);
        }
        group.push({
          child,
          since: item.since,
          role: child.role?.name ?? child.roleName,
          title: child.title,
          childId: child.id,
          reason: item.reason,
        });
      }
      for (const [conversationId, entries] of byConversation) {
        void manager
          .#run(async () => {
            const pending = entries.filter((entry) => {
              if (manager.#closed) return false;
              if (["finished", "stopped"].includes(entry.child.state))
                return false;
              const current = entry.child.terminalId
                ? manager.terminals.summary(entry.child.terminalId)?.cliStatus
                : undefined;
              return (
                current?.state === "active" &&
                current.stalledSince === entry.since
              );
            });
            if (pending.length === 0) return;
            const parent = manager.#conversation(conversationId).terminalId;
            if (!manager.terminals.isCliRunning(parent)) return;
            await manager.#sendParentNotice(
              conversationId,
              teamStallNotice(pending),
              "unresponsive",
            );
          }, `stall-notice:${conversationId}`)
          .catch(() => {
            console.error("Team CLI stall notification failed");
          });
      }
    };
    terminals.onCliProcessesChanged = () => manager.conditionsChanged();
    terminals.onDelivered = (id) => {
      for (const child of manager.#children.values()) {
        if (child.parentNoticeDeliveryId === id)
          manager.#clearParentNotice(child);
        if (
          child.assignmentEventId &&
          id === "assignment:" + child.assignmentEventId
        )
          manager.#assignmentDelivered(child);
        const file = child.pendingMessageFiles?.find(
          (f) => (child.pendingDeliveryIds?.[f] ?? f) === id,
        );
        if (file) manager.#delivered(child, file);
      }
    };
    terminals.onPendingDeliveriesLost = (ids) => {
      for (const child of manager.#children.values())
        if (
          child.parentNoticeDeliveryId &&
          ids.has(child.parentNoticeDeliveryId)
        )
          manager.#pendingNotice(child);
    };
    terminals.onCliResumed = (terminalId) => {
      const conversation = [...manager.#conversations.values()].find(
        (c) => c.terminalId === terminalId,
      );
      if (
        !conversation ||
        manager.#handoffs.has(conversation.id) ||
        !terminals.isCliRunning(terminalId)
      )
        return;
      const targets = manager
        .#conversationMembers(conversation.id)
        .filter(
          (child) => child.parentNoticePending && child.parentNoticeNeedsResume,
        );
      if (targets.length)
        void manager.#sendParentNotice(
          conversation.id,
          teamPendingUpdatesNotice(targets.length),
          "resume",
          targets,
          `parent-resume:${conversation.id}:${randomUUID()}`,
        );
    };
    terminals.onUsageChanged = () => manager.conditionsChanged();
    const bound = new Set<string>();
    for (const child of manager.#children.values()) {
      for (const file of child.pendingMessageFiles ?? []) {
        const id = child.pendingDeliveryIds?.[file] ?? file;
        terminals.bindDelivery(
          id,
          () => {
            if ((child.pendingDeliveryIds?.[file] ?? file) === id)
              manager.#delivered(child, file);
          },
          child.terminalId,
        );
      }
      const id = child.parentNoticeDeliveryId;
      if (id && !bound.has(id)) {
        bound.add(id);
        terminals.bindDelivery(
          id,
          () =>
            manager.#noticeDelivered(
              manager.#conversationMembers(child.conversation),
              id,
            ),
          manager.#conversation(child.conversation).terminalId,
        );
      }
    }
    // A continuing CLI can finish while Host is restarting, before team handlers
    // are attached. Reconcile the adapter's recovered failure once here.
    for (const child of manager.#children.values()) {
      if (!child.terminalId) continue;
      const state = terminals.summary(child.terminalId)?.cliStatus;
      if (state?.outcome === "failure")
        await terminals.onCliState(child.terminalId, state);
      if (
        !childHasEnded(child.state) &&
        (terminals.summary(child.terminalId)?.cliStatus?.state === "active" ||
          (!state && child.state === "running"))
      ) {
        const current = terminals.summary(child.terminalId)?.cliStatus;
        if (current) manager.#cliStates.set(child.id, "active");
        manager.#checkBaselines.set(
          child.id,
          Math.max(
            current?.since ?? child.startedAt ?? Date.now(),
            child.reportedAt ?? 0,
            child.questionedAt ?? 0,
          ),
        );
      }
    }
    await terminals.activateTeamEvents();
    // Restored delegations must start watching usage even without a Client.
    manager.conditionsChanged();
    manager.#storageTimer = setInterval(
      () => void manager.#cleanupStorage(),
      6 * 60 * 60 * 1000,
    ).unref();
    return manager;
  }
  async #applyCliState(child: TeamChild, state: HookState): Promise<void> {
    if (state.state !== "active" || state.stalledSince === undefined)
      this.#notifiedStalls.delete(child.id);
    if (
      state.state === "active" &&
      child.state === "failed" &&
      this.#cliFailures.has(child.id)
    ) {
      child.state = "running";
      this.#cliFailures.delete(child.id);
      delete child.failure;
      delete child.cliError;
    }
    if (state.state === "active" && !childHasEnded(child.state)) {
      if (!this.#checkBaselines.has(child.id)) {
        this.#checkBaselines.set(
          child.id,
          Math.max(Date.now(), child.reportedAt ?? 0, child.questionedAt ?? 0),
        );
        this.#scheduleCheckIn();
      }
    } else {
      this.#checkBaselines.delete(child.id);
    }
    this.#scheduleCheckIn();
    this.#cliStates.set(child.id, state.state);
    this.#saveChild(child);
    await this.#measureChild(child);
    const previous = child.parentResponse;
    child.parentResponse = responseAfterCliState(child, state);
    if (
      child.parentResponse === "unreported" &&
      child.parentResponse !== previous
    ) {
      this.#saveChild(child);
      await this.#notice(child, "is idle without a report or question");
    }
    this.#saveChild(child);
    if (
      state.outcome !== "failure" ||
      !["running", "question"].includes(child.state)
    )
      return;
    const failure = state.failure ?? child.failure ?? "CLI reported a failure.";
    this.#cliFailures.add(child.id);
    child.state = "failed";
    child.failure = failure;
    child.cliError = true;
    this.#saveChild(child);
    await this.#notice(child, "failed");
  }
  #markLostTerminals() {
    // With no surviving daemon there is no live queue to clear. Only lines
    // still in the saved queue are known not to have reached the PTY.
    const checked = new Set<string>();
    const lost = new Set<string>();
    for (const child of this.#children.values()) {
      if (child.parentNoticeDeliveryId) {
        if (!checked.has(child.conversation)) {
          checked.add(child.conversation);
          const parent = this.#conversation(child.conversation).terminalId;
          const saved = this.store.terminalCli(parent);
          for (const line of saved?.runtime?.pendingLines ?? [])
            if (line.deliveryId) lost.add(line.deliveryId);
        }
        if (lost.has(child.parentNoticeDeliveryId)) this.#pendingNotice(child);
      }
      if (child.terminalId && this.store.hasFinalScreen(child.terminalId))
        continue;
      if (child.terminalId && this.terminals.isCliRunning(child.terminalId))
        continue;
      if (
        (child.startedAt !== undefined || child.state === "waiting") &&
        child.state !== "finished"
      ) {
        child.state = "stopped";
        child.stoppedBy = "host_restart";
        delete child.waiting;
        delete child.capacityReasons;
        // A crash gives no CLI exit time. Do not count Host downtime as work
        // or let a later successful resume fill the missing measurement.
        delete child.startedAt;
        delete child.elapsedMs;
        child.elapsedUnavailable = true;
        this.#cliStates.delete(child.id);
        this.#cancelUnresumable(child);
        this.#saveChild(child);
      }
      if (child.terminalId && child.state !== "finished") {
        const record = this.store.terminal(child.terminalId);
        if (record) {
          record.state = "error";
          record.restartPending = false;
          this.store.putTerminal(record);
        }
      }
    }
  }
  #indexChild(child: TeamChild): void {
    const parent = this.#conversation(child.conversation);
    for (const [index, key] of [
      [this.#conversationChildren, child.conversation],
      [this.#worktreeChildren, parent.cwd],
    ] as const) {
      let ids = index.get(key);
      if (!ids) index.set(key, (ids = new Set()));
      ids.add(child.id);
    }
    if (child.terminalId && !this.store.hasFinalScreen(child.terminalId)) {
      this.#terminalChildren.set(child.terminalId, child);
      this.terminals.identifyTeamChild(
        child.terminalId,
        child.id,
        child.conversation,
      );
    }
  }
  listChildren(query: { conversation?: string; cwd?: string } = {}): {
    children: ChildSummary[];
  } {
    const ids =
      query.conversation !== undefined
        ? (this.#conversationChildren.get(query.conversation) ?? [])
        : query.cwd !== undefined
          ? (this.#worktreeChildren.get(query.cwd) ?? [])
          : this.#children.keys();
    const teams = new Map<string, ReturnType<HostStore["readTeamCurrent"]>>();
    return {
      children: [...ids]
        .map((id) => this.#children.get(id)!)
        .map((child) => this.#queries.childSummary(child, teams)),
    };
  }
  #isWorking(child: TeamChild): boolean {
    if (this.#closed) return false;
    if (child.startedAt === undefined) return false;
    if (!["running", "question", "reported"].includes(child.state))
      return false;
    if (!child.terminalId || !this.terminals.isCliRunning(child.terminalId))
      return false;
    const state =
      this.#cliStates.get(child.id) ??
      this.terminals.summary(child.terminalId)?.cliStatus?.state;
    return (
      state === "active" || (state === undefined && child.state === "running")
    );
  }
  #measureWork(child: TeamChild): void {
    // Missing means a task recorded before work-time measurement was introduced.
    if (child.workMs === undefined) return;
    const now = Date.now();
    const started = this.#workStarted.get(child.id);
    if (started !== undefined) child.workMs += Math.max(0, now - started);
    if (this.#isWorking(child)) this.#workStarted.set(child.id, now);
    else this.#workStarted.delete(child.id);
  }
  #storeChild(child: TeamChild): void {
    if (child.state !== "waiting" || child.waiting !== "capacity")
      delete child.capacityReasons;
    this.#measureWork(child);
    if (child.state !== "running") this.#checkIns.delete(child.id);
    this.#indexChild(child);
    const stored = JSON.stringify(child);
    if (this.#storedChildren.get(child.id) !== stored) {
      this.store.putTeamChild(child);
      this.#storedChildren.set(child.id, stored);
    }
  }
  #saveChild(child: TeamChild): void {
    this.#storeChild(child);
    this.#publishChild(child);
  }
  #publishChild(child: TeamChild): void {
    const summary = this.#queries.childSummary(child, new Map());
    const published = JSON.stringify(summary);
    if (this.#publishedChildren.get(child.id) !== published) {
      this.publish({ type: "teams.child.updated", child: summary });
      this.#publishedChildren.set(child.id, published);
    }
  }
  async #measureChild(child: TeamChild): Promise<void> {
    await this.#measureChildren([child], false, true);
  }
  async #measureChildren(
    children: TeamChild[],
    periodic = false,
    /** Use the last value of a definition's script and measure in the
     * background, so a script that does not return does not hold a command
     * or screen. */
    backgroundScripts = false,
  ): Promise<void> {
    await Promise.all(
      children.map(async (child) => {
        if (!child.terminalId) {
          this.#saveChild(child);
          return;
        }
        const terminalId = child.terminalId;
        const measured = this.terminals
          .sessionTokens(terminalId)
          .then((tokens) => {
            if (
              tokens &&
              (!periodic || this.terminals.isCliRunning(terminalId))
            )
              child.tokens = tokens;
            this.#saveChild(child);
          });
        if (backgroundScripts && this.terminals.usesScriptTokens(terminalId)) {
          void measured.catch(() => {});
          this.#saveChild(child);
          return;
        }
        await measured;
      }),
    );
    const groups = new Map<string, TeamChild[]>();
    for (const child of children) {
      if (child.worktreeRemoved || !child.cwd || !child.baseCommit) continue;
      const group = groups.get(child.cwd) ?? [];
      group.push(child);
      groups.set(child.cwd, group);
    }
    await Promise.all(
      [...groups].map(async ([cwd, group]) => {
        const active = [...this.#children.values()].filter(
          (other) =>
            other.cwd === cwd &&
            this.terminals.isCliRunning(other.terminalId ?? ""),
        );
        const source = active.find((child) => child.baseCommit) ?? group[0]!;
        try {
          const reading =
            this.#gitReadings.get(cwd) ??
            worktreeChanges(cwd, source.baseCommit!);
          this.#gitReadings.set(cwd, reading);
          let changes: import("@iori/protocol").Changes;
          try {
            changes = await reading;
          } finally {
            if (this.#gitReadings.get(cwd) === reading)
              this.#gitReadings.delete(cwd);
          }
          const { branch, head } = await worktreeHead(cwd);
          for (const child of new Set([...group, ...active])) {
            if (
              periodic &&
              !this.terminals.isCliRunning(child.terminalId ?? "")
            )
              continue;
            child.branch = branch;
            child.changes = changes;
            child.headCommit = head !== child.baseCommit ? head : undefined;
            this.#saveChild(child);
          }
        } catch {
          /* Keep a completed measurement; never substitute zero. */
        }
      }),
    );
  }
  /** The last chance to record what the undecided children did here. */
  async #measureBeforeRemoval(
    cwd: string,
    children: TeamChild[],
  ): Promise<void> {
    for (const child of children) {
      if (child.state === "finished" || !child.baseCommit) continue;
      try {
        const changes = await worktreeChanges(cwd, child.baseCommit);
        const { branch, head } = await worktreeHead(cwd);
        child.changes = changes;
        child.branch = branch;
        child.headCommit = head !== child.baseCommit ? head : undefined;
        this.#saveChild(child);
      } catch {
        /* Keep a completed measurement; never substitute zero. */
      }
    }
  }
  boards() {
    return this.#queries.boards();
  }
  board(cwd: string) {
    return this.#queries.board(cwd, (active) =>
      this.#run(
        () => this.#measureChildren(active, true, true),
        `board:${cwd}`,
      ),
    );
  }
  records(filter: RecordsFilter) {
    return this.#queries.records(filter);
  }
  taskEvents(params: TeamParamsByMethod["teams.task.events"]) {
    return this.#queries.taskEvents(params);
  }
  taskHistory(id: string, childId?: string) {
    return this.#queries.taskHistory(id, childId);
  }
  #replyState(child: TeamChild): TeamChild["state"] | "starting" {
    return this.#startups.has(child) && child.state === "waiting"
      ? "starting"
      : child.state;
  }
  #conversationMembers(id: string) {
    return [...(this.#conversationChildren.get(id) ?? [])].map((childId) =>
      this.#children.get(childId)!,
    );
  }

  // Block new commands and reservations before waiting for an already accepted
  // delegation or startup. Do not hold a child's queue while startup replays hooks.
  async #reserve(conversations: string[], separateChildren: TeamChild[] = []) {
    if (
      conversations.some(
        (id) =>
          this.#closing.has(id) ||
          this.#handoffs.has(id) ||
          this.#conversationMembers(id).some((child) =>
            this.#closingChildren.has(child.id),
          ),
      ) ||
      separateChildren.some(
        (child) =>
          this.#closing.has(child.conversation) ||
          this.#closingChildren.has(child.id),
      )
    )
      throw new Error("Team conversation is changing.");
    for (const id of conversations) this.#closing.add(id);
    for (const child of separateChildren) this.#closingChildren.add(child.id);
    const release = () => {
      for (const id of conversations) this.#closing.delete(id);
      for (const child of separateChildren)
        this.#closingChildren.delete(child.id);
      this.conditionsChanged();
    };
    try {
      await Promise.all(conversations.map((id) => this.#serials.get(id)));
      const children = conversations
        .flatMap((id) => this.#conversationMembers(id))
        .concat(separateChildren);
      await Promise.all(children.map((child) => this.#serials.get(child.id)));
      await Promise.all(children.map((child) => this.#startups.get(child)));
      return release;
    } catch (error) {
      release();
      throw error;
    }
  }

  async #stopGroup(children: TeamChild[], parents: TeamConversation[]) {
    for (const child of children) {
      if (
        child.state === "finished" &&
        (!child.terminalId || !this.store.terminalSummary(child.terminalId))
      )
        continue;
      await this.#run(async () => {
        const ending = child.state !== "finished" && child.state !== "stopped";
        if (ending) await this.#measureChild(child);
        if (child.terminalId && this.store.terminalSummary(child.terminalId))
          await this.terminals.stopTeamTerminal(child.terminalId);
        if (ending) {
          this.#elapsed(child);
          child.state = "stopped";
          child.stoppedBy = "user";
          delete child.waiting;
          delete child.waitingReasons;
          delete child.capacityReasons;
          this.#saveChild(child);
          this.#dispose(child.id);
        }
      }, child.id);
    }
    for (const parent of parents) {
      if (
        parent.previousParentTerminalId &&
        this.store.terminalSummary(parent.previousParentTerminalId)
      )
        await this.terminals.stopTeamTerminal(parent.previousParentTerminalId);
      await this.terminals.stopTeamTerminal(parent.terminalId);
    }
  }

  async #archiveGroup(
    children: TeamChild[],
    parents: TeamConversation[],
    worktreeRemoved: boolean,
  ) {
    const ids = new Set<string>();
    // A CLI can flush its last output while it is being stopped. Take this
    // snapshot after every stop has succeeded and before the database write.
    for (const child of children) {
      if (!child.terminalId || !this.store.terminalSummary(child.terminalId))
        continue;
      await this.terminals.saveStoppedScreen(child.terminalId);
      ids.add(child.terminalId);
    }
    const closedAt = Date.now();
    const updated = this.store.transaction(() => {
      const updates = children.map((child) => {
        const next = { ...child };
        this.#cancelPending(next);
        if (worktreeRemoved) next.worktreeRemoved = true;
        if (child.terminalId && ids.has(child.terminalId))
          saveTerminalScreen(this.store, child.terminalId, next);
        this.store.putTeamChild(next);
        return next;
      });
      for (const id of ids) this.store.removeTerminal(id);
      for (const parent of parents) {
        this.store.removeTerminal(parent.terminalId);
        ids.add(parent.terminalId);
        const previous = parent.previousParentTerminalId;
        if (previous) {
          if (this.store.terminalSummary(previous)) {
            if (worktreeRemoved) saveTerminalScreen(this.store, previous);
            this.store.removeTerminal(previous);
            ids.add(previous);
          }
          if (!worktreeRemoved) {
            this.store.deleteFinalScreen(previous);
            this.store.putTeamConversation({
              ...parent,
              previousParentTerminalId: undefined,
            });
          }
        }
        if (!worktreeRemoved)
          this.store.markConversationClosed(
            parent.id,
            closedAt,
            "parent_closed",
          );
      }
      return updates;
    });
    for (const parent of parents) {
      if (!worktreeRemoved) {
        delete parent.previousParentTerminalId;
        parent.closedAt = closedAt;
        parent.closedReason = "parent_closed";
      }
      void this.terminals.retireCommand(parent.parentRouteId ?? parent.id);
    }
    for (const next of updated) {
      const child = this.#children.get(next.id)!;
      Object.assign(child, next);
      this.#eventsChanged(child.task, child.conversation);
      this.#storedChildren.set(child.id, JSON.stringify(child));
      if (child.terminalId && ids.has(child.terminalId)) {
        this.#dispose(child.id);
        this.#terminalChildren.delete(child.terminalId);
      }
      this.#publishChild(child);
    }
    await Promise.all([...ids].map((id) => this.terminals.releaseTerminal(id)));
  }

  async closeParent(
    id: string,
    terminalId: string,
    confirmed: (children: TeamChild[]) => boolean,
  ) {
    if (!confirmed(this.#conversationMembers(id))) return false;
    const release = await this.#reserve([id]);
    try {
      const parent = this.#conversation(id);
      if (
        parent.terminalId !== terminalId ||
        !this.store.terminalSummary(terminalId)
      )
        throw new Error("Team parent changed.");
      const children = this.#conversationMembers(id);
      if (!confirmed(children)) return false;
      await this.#stopGroup(children, [parent]);
      await this.#archiveGroup(children, [parent], false);
      return true;
    } finally {
      release();
    }
  }

  #worktreeGroup(path: string) {
    const parents = [...this.#conversations.values()].filter(
      (c) =>
        relative(c.cwd, path) === "" &&
        this.store.terminalSummary(c.terminalId),
    );
    const owned = new Set(parents.map((c) => c.id));
    const children = [...this.#children.values()].filter(
      (child) =>
        !child.worktreeRemoved &&
        (owned.has(child.conversation) ||
          (child.cwd && relative(child.cwd, path) === "")),
    );
    return { parents, children };
  }

  #checkWorktreeAvailable(cwd: string) {
    for (const path of this.#removingWorktrees)
      if (relative(path, cwd) === "")
        throw new Error(`Worktree "${basename(cwd)}" is being removed.`);
  }

  #setWorktreeCreating(path: string, creating: boolean): void {
    this.store.workspaceIndex?.setCreating([path], creating);
  }

  async stopWorktrees(paths: string[]) {
    const group = () => paths.map((path) => this.#worktreeGroup(path));
    const initial = group();
    const closing = new Set(initial.flatMap((g) => g.parents.map((c) => c.id)));
    for (const path of paths) this.#checkWorktreeAvailable(path);
    for (const path of paths) this.#removingWorktrees.add(path);
    let unreserve: (() => void) | undefined;
    const release = () => {
      try {
        unreserve?.();
      } finally {
        for (const path of paths) this.#removingWorktrees.delete(path);
      }
    };
    try {
      unreserve = await this.#reserve(
        [...closing],
        initial
          .flatMap((g) => g.children)
          .filter((child) => !closing.has(child.conversation)),
      );
      const groups = group();
      const children = [...new Set(groups.flatMap((g) => g.children))];
      const parents = [...new Set(groups.flatMap((g) => g.parents))];
      const stopped =
        parents.length > 0 ||
        children.some(
          (child) => child.state !== "stopped" && child.state !== "finished",
        );
      await this.#stopGroup(children, parents);
      const paused = new Map(paths.map((path, i) => [path, groups[i]!]));
      return {
        release,
        stopped,
        forgetWorktree: async (path: string) => {
          const group = paused.get(path)!;
          await this.#archiveGroup(
            group.children.filter((child) => !child.worktreeRemoved),
            group.parents,
            true,
          );
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  }

  async stopChild(
    context: StoreContext,
    id: string,
  ): Promise<Response<{ childId: string }>> {
    return this.#run(async () => {
      const previous = this.store.terminalOperationResult<{ childId: string }>(
        context,
      );
      if (previous) return { ok: true, result: previous };
      const child = this.#children.get(id);
      if (!child) return { ok: false, error: { code: "invalid_request" } };
      if (child.state !== "finished") {
        await this.#stopChild(child, "user");
        this.conditionsChanged();
      }
      const result = { childId: id };
      this.store.saveTerminalOperationResult(context, result);
      return { ok: true, result };
    }, id);
  }
  #run<T>(action: () => Promise<T>, key = "host"): Promise<T> {
    if (this.#closed) return Promise.reject(new Error("Host is stopping."));
    const operation = (this.#serials.get(key) ?? Promise.resolve()).then(
      action,
    );
    const tail = operation.then(
      () => {},
      () => {},
    );
    this.#serials.set(key, tail);
    void tail.then(() => {
      if (this.#serials.get(key) === tail) this.#serials.delete(key);
    });
    return operation;
  }
  conditionsChanged(): void {
    if (this.#closed) return;
    this.#scheduleCheckIn();
    this.#drainRequested = true;
    if (this.#draining) return;
    this.#draining = true;
    this.#allocation = Promise.resolve()
      .then(async () => {
        try {
          while (this.#drainRequested && !this.#closed) {
            this.#drainRequested = false;
            await this.#drain();
          }
        } finally {
          this.#draining = false;
        }
      })
      .catch(() => {
        /* A later change retries assignment; commands remain usable. */
      });
  }
  async #restoreTerminals(terminalId?: string): Promise<void> {
    for (const c of this.#conversations.values()) {
      if (terminalId && c.terminalId !== terminalId) continue;
      if (!this.store.terminal(c.terminalId)) continue;
      const running = this.terminals.isCliRunning(c.terminalId);
      const configure =
        Boolean(terminalId) ||
        running ||
        Boolean(this.store.terminalSetup(c.terminalId));
      try {
        let instructions: string | ((directory: string) => string);
        try {
          instructions = await readFile(c.instructionFile, "utf8");
        } catch {
          // Rebuild a missing file from the team version this conversation
          // started with, the same way a launch writes it.
          const team = this.store.readTeamVersion(
            c.teamId,
            c.teamVersion,
          )?.team;
          if (!team) {
            this.terminals.markTeamTerminalUnrestored(c.terminalId);
            continue;
          }
          instructions = (directory) =>
            parentTeamText(team, {
              directory,
              windows: process.platform === "win32",
            });
          await mkdir(dirname(c.instructionFile), {
            recursive: true,
            mode: 0o700,
          });
          await writeFile(c.instructionFile, "", { mode: 0o600, flag: "wx" });
        }
        // Rebuild a missing instruction file at startup. A stopped parent
        // receives its launch environment when its Terminal is reopened.
        if (!configure && typeof instructions === "string") continue;
        const options = await this.#options(
          { conversation: c.id, parentRouteId: c.parentRouteId },
          c.parent,
          c.instructionFile,
          instructions,
          undefined,
          !terminalId,
          !running || Boolean(this.store.terminalSetup(c.terminalId)),
          c.terminalId,
        );
        if (configure)
          this.terminals.configureTeamTerminal(c.terminalId, options);
      } catch {
        this.terminals.markTeamTerminalUnrestored(c.terminalId);
      }
    }
    for (const child of this.#children.values()) {
      if (
        (terminalId && child.terminalId !== terminalId) ||
        !child.terminalId ||
        !child.candidate ||
        !child.instructionFile ||
        !this.terminals.isCliRunning(child.terminalId)
      )
        continue;
      try {
        const instructions = await readFile(child.instructionFile, "utf8");
        this.terminals.configureTeamTerminal(
          child.terminalId,
          await this.#options(
            { conversation: child.conversation, child: child.id },
            child.candidate,
            child.instructionFile,
            instructions,
            undefined,
            true,
            Boolean(this.store.terminalSetup(child.terminalId)),
            child.terminalId,
          ),
        );
      } catch {
        this.terminals.markTeamTerminalUnrestored(child.terminalId);
      }
    }
  }
  async #options(
    caller: Caller,
    candidate: Candidate | AssignedCandidate,
    instructionFile: string,
    instructions: string | ((directory: string) => string),
    initial?: (directory: string, instruction: string) => Promise<string>,
    preserveRoute = false,
    prepareOnly = !preserveRoute,
    restoreTerminalId?: string,
  ): Promise<TeamTerminalOptions> {
    const key = commandKey(caller);
    if (!preserveRoute) this.#dispose(key, false);
    const route = await this.terminals.registerCommand(
      caller,
      this.terminals.teamCommandDirectory(candidate.cli),
      { rotate: !preserveRoute, prepareOnly },
    );
    const commandDirectory = route.env.IORI_COMMAND_BIN!;
    const deliveryDirectory = route.env.IORI_TEAM_FILES_DIRECTORY!;
    this.#deliveryDirectories.set(key, deliveryDirectory);
    if (typeof instructions === "function") {
      instructions = instructions(commandDirectory);
      await writeFile(instructionFile, instructions, { mode: 0o600 });
    }
    instructions = updateTeamCommandLocation(
      instructions,
      commandDirectory,
      process.platform === "win32",
    );
    // Canonical files stay in Host storage; route retirement removes all copies.
    const deliveredInstruction = await copyDeliveryFile(
      instructionFile,
      deliveryDirectory,
      instructions,
    );
    const initialInput = await initial?.(
      deliveryDirectory,
      deliveredInstruction,
    );
    const child = caller.child ? this.#children.get(caller.child) : undefined;
    const role = child?.roleId;
    const team = {
      candidate:
        "minimum" in candidate ? candidate : launchCandidate(candidate),
      instructionFile: deliveredInstruction,
      trustWorkspace: false,
      teamFilesDirectory: deliveryDirectory,
      commandDirectory,
      commandMailboxDirectory: route.env.IORI_COMMAND_DIRECTORY!,
      instructions,
      ...(initialInput ? { initial: initialInput } : {}),
    };
    const rules = cliDefinitions.find(
      (definition) => definition.id === candidate.cli,
    )?.teamRules;
    if (restoreTerminalId && rules) {
      const record = this.store.terminal(restoreTerminalId);
      const setup = this.store.terminalSetup(restoreTerminalId);
      const directory =
        this.store.terminalWorktree(restoreTerminalId) ?? record?.cwd;
      const environment =
        directory &&
        (await this.store.worktreeEnvironment(directory, setup?.rootPath));
      await writeTeamRules(
        rules,
        team,
        environment
          ? worktreeContextText(
              Number(environment.IORI_PORT),
              this.terminals.browserPreviewReady?.(),
            )
          : undefined,
      );
    }
    return {
      team,
      env: route.env,
      conversation: caller.conversation,
      parentRouteId: caller.parentRouteId,
      ...(caller.child ? { child: caller.child } : {}),
      ...(role ? { role } : {}),
    };
  }
  #clearCheckTimer(): void {
    if (this.#checkTimer) {
      clearTimeout(this.#checkTimer);
      this.#checkTimer = undefined;
    }
  }
  #scheduleCheckIn(): void {
    if (this.#closed || this.#checkTimer) return;
    let hasEligible = false;
    for (const childId of [...this.#checkBaselines.keys()]) {
      const child = this.#children.get(childId);
      if (!child || childHasEnded(child.state)) {
        this.#checkBaselines.delete(childId);
        continue;
      }
      const conversation = this.#conversations.get(child.conversation);
      const team = conversation
        ? this.store.readTeamCurrent(conversation.teamId)?.saved
        : undefined;
      if (team?.checkMinutes) {
        hasEligible = true;
        break;
      }
    }
    hasEligible ||= [...this.#children.values()].some(
      (child) => this.#backgroundWait(child) !== undefined,
    );
    if (!hasEligible) return;
    const { pollMs } = checkInTiming();
    this.#checkTimer = setTimeout(() => {
      this.#checkTimer = undefined;
      if (this.#closed) return;
      this.#runCheckIns();
      this.#runBackgroundWakes();
      this.#scheduleCheckIn();
    }, pollMs);
    this.#checkTimer.unref();
  }
  #backgroundWait(
    child: TeamChild,
  ): { since: number; minutes: number } | undefined {
    if (!child.terminalId || child.state !== "running") return;
    const terminal = this.terminals.summary(child.terminalId);
    const state = terminal?.cliStatus;
    if (
      !terminal?.cli ||
      terminal.setup ||
      !state ||
      !["done", "idle"].includes(state.state) ||
      !state.backgroundTasks?.length
    )
      return;
    const conversation = this.#conversations.get(child.conversation);
    const team = conversation
      ? this.store.readTeamCurrent(conversation.teamId)?.saved
      : undefined;
    const minutes = team?.backgroundWakeMinutes ?? defaultBackgroundWakeMinutes;
    return minutes ? { since: state.since, minutes } : undefined;
  }
  #runBackgroundWakes(): void {
    const { minuteMs } = checkInTiming();
    const now = Date.now();
    for (const child of this.#children.values()) {
      const wait = this.#backgroundWait(child);
      if (!wait) {
        this.#backgroundWakes.delete(child.id);
        continue;
      }
      let wake = this.#backgroundWakes.get(child.id);
      if (wake?.since !== wait.since) {
        wake = { since: wait.since, sentAt: wait.since, pending: false };
        this.#backgroundWakes.set(child.id, wake);
      }
      if (wake.pending || now - wake.sentAt < wait.minutes * minuteMs) continue;
      wake.pending = true;
      const current = wake;
      void this.#run(async () => {
        const latest = this.#backgroundWait(child);
        if (
          this.#closed ||
          !latest ||
          latest.since !== current.since ||
          now - current.sentAt < latest.minutes * minuteMs
        ) {
          current.pending = false;
          return;
        }
        const minutes =
          Math.floor((now - current.since) / (latest.minutes * minuteMs)) *
          latest.minutes;
        await this.terminals.sendLine(
          child.terminalId!,
          teamBackgroundWakeNotice(minutes),
          () => {
            current.sentAt = current.since + minutes * minuteMs;
            current.pending = false;
            // This is an internal prompt, so the next response must still report.
            child.parentResponse = "pending";
            this.#saveChild(child);
          },
          `background-wake:${child.id}:${current.since}:${now}`,
          { kind: "background_wake", createdAt: now },
        );
      }, child.id).catch(() => {
        current.pending = false;
        console.error("Team background command reminder failed");
      });
    }
  }
  #runCheckIns(): void {
    if (this.#closed) return;
    const { minuteMs } = checkInTiming();
    const now = Date.now();
    const byConversation = new Map<
      string,
      {
        child: TeamChild;
        sentAt: number;
        role?: string;
        title: string;
        childId: string;
        minutes: number;
      }[]
    >();
    for (const [childId, baseline] of [...this.#checkBaselines.entries()]) {
      const child = this.#children.get(childId);
      if (!child || childHasEnded(child.state)) {
        this.#checkBaselines.delete(childId);
        continue;
      }
      const terminal = child.terminalId
        ? this.terminals.summary(child.terminalId)
        : undefined;
      const status = terminal?.cliStatus;
      if (terminal?.setup) {
        this.#checkBaselines.set(childId, now);
        continue;
      }
      if (!terminal?.cli || (status && status.state !== "active")) {
        this.#checkBaselines.delete(childId);
        continue;
      }
      if (
        status?.stalledSince !== undefined ||
        this.#notifiedStalls.has(childId)
      )
        continue;
      const conversation = this.#conversations.get(child.conversation);
      const minutes = conversation
        ? this.store.readTeamCurrent(conversation.teamId)?.saved?.checkMinutes
        : undefined;
      if (!minutes) continue;
      if (now - baseline < minutes * minuteMs) continue;
      this.#checkBaselines.set(childId, now);
      let group = byConversation.get(child.conversation);
      if (!group) {
        group = [];
        byConversation.set(child.conversation, group);
      }
      group.push({
        child,
        sentAt: now,
        role: child.role?.name ?? child.roleName,
        title: child.title,
        childId: child.id,
        minutes,
      });
    }
    for (const [conversationId, entries] of byConversation) {
      void this.#run(async () => {
        const pending = entries.filter((entry) => {
          if (this.#closed) return false;
          if (childHasEnded(entry.child.state)) return false;
          if (this.#checkBaselines.get(entry.child.id) !== entry.sentAt)
            return false;
          const terminal = entry.child.terminalId
            ? this.terminals.summary(entry.child.terminalId)
            : undefined;
          const status = terminal?.cliStatus;
          return (
            !!terminal?.cli &&
            !terminal.setup &&
            (!status || status.state === "active") &&
            status?.stalledSince === undefined &&
            !this.#notifiedStalls.has(entry.child.id)
          );
        });
        if (pending.length === 0) return;
        const parent = this.#conversation(conversationId).terminalId;
        if (!this.terminals.isCliRunning(parent)) return;
        for (const { childId, minutes, sentAt } of pending)
          this.#checkIns.set(childId, { minutes, at: sentAt });
        await this.#sendParentNotice(
          conversationId,
          teamCheckInNotice(pending),
          "check",
        );
      }, `check-in:${conversationId}`).catch(() => {
        console.error("Team CLI check-in notification failed");
      });
    }
  }
  #dispose(key: string, retire = true): void {
    this.#cliFailures.delete(key);
    this.#notifiedStalls.delete(key);
    this.#checkIns.delete(key);
    this.#checkBaselines.delete(key);
    this.#backgroundWakes.delete(key);
    const child = this.#children.get(key);
    if (child?.terminalId)
      void this.terminals.releaseSessionTokens(child.terminalId);
    if (retire) void this.terminals.retireCommand(key);
    this.#deliveryDirectories.delete(key);
  }
  async #file(directory: string, name: string, text: string): Promise<string> {
    const path = join(this.root, "team-files", directory);
    await mkdir(path, { recursive: true, mode: 0o700 });
    const file = join(path, name);
    await writeFile(file, text, { mode: 0o600 });
    return file;
  }
  async #parentOptions(
    caller: Caller,
    team: Team,
    parent: Candidate,
    request?: { file: string; text?: string },
  ) {
    const directory = join(caller.conversation, caller.parentRouteId ?? "");
    const file = await this.#file(directory, "parent.md", "");
    const options = await this.#options(
      caller,
      parent,
      file,
      (directory) =>
        parentTeamText(team, {
          directory,
          windows: process.platform === "win32",
        }),
      request &&
        (async (directory, instruction) => {
          const path = await copyDeliveryFile(
            request.file,
            directory,
            request.text,
          );
          return teamRequestPrompt(
            cliDefinitions.find((definition) => definition.id === parent.cli),
            instruction,
            path,
          );
        }),
    );
    options.teamId = team.id;
    return { file, options };
  }
  async launch(
    context: StoreContext,
    teamId: string,
    cwd: string,
    setup?: WorktreeSetup,
    requestFile?: string,
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#run(async () => {
      const previous =
        this.store.terminalOperationResult<TerminalCreatedResult>(context);
      if (previous) return { ok: true, result: previous };
      const team = this.store.readTeamCurrent(teamId)?.saved;
      if (!team || !team.parent.cli)
        return { ok: false, error: { code: "invalid_request" } };
      const id = randomUUID();
      const { file, options } = await this.#parentOptions(
        { conversation: id },
        team,
        team.parent,
        requestFile === undefined ? undefined : { file: requestFile },
      );
      const response = await this.terminals.createTerminal(
        context,
        cwd,
        undefined,
        team.parent.cli,
        options,
        setup,
      );
      if (!response.ok) {
        this.#dispose(id);
        return response;
      }
      const conversation: TeamConversation = {
        id,
        terminalId: response.result.terminal.id,
        startedAt: response.result.terminal.createdAt,
        teamId,
        teamVersion: team.version,
        teamName: team.name,
        cwd: response.result.terminal.worktreePath!,
        parent: team.parent,
        instructionFile: file,
      };
      this.#conversations.set(id, conversation);
      this.store.putTeamConversation(conversation);
      return response;
    });
  }
  #handoffText(conversation: TeamConversation, note?: string): string {
    const completedAt = (child: TeamChild) =>
      child.decidedAt ?? child.endedAt ?? child.createdAt;
    const tasks = [...(this.#conversationChildren.get(conversation.id) ?? [])]
      .map((id) => this.#children.get(id)!)
      .sort((a, b) => completedAt(a) - completedAt(b))
      .map((child) => ({
        taskId: child.task,
        planNumber: this.#tasks.get(child.task)?.plan,
        childId: child.id,
        role: child.role?.name ?? child.roleName ?? child.roleId,
        title: child.title,
        state: this.#replyState(child),
        waitingReasons: [
          ...(child.waiting ? [child.waiting] : []),
          ...(child.waitingReasons ?? []).map((entry) => entry.reason),
          ...(child.parentResponse === "unreported" ? ["no_report"] : []),
        ],
        worktree: child.worktreeRemoved ? undefined : child.cwd,
        branch: child.worktreeRemoved ? undefined : child.branch,
        decision: child.decision,
        reason: child.reason ?? child.stoppedBy ?? child.failure,
        reportFiles: child.reportFiles.flatMap(
          (file) =>
            this.store.messageReference(child.task, file)?.eventId ?? [],
        ),
        questionFiles: child.questionFiles.flatMap(
          (file) =>
            this.store.messageReference(child.task, file)?.eventId ?? [],
        ),
      }));
    return parentHandoffText({
      plan: conversation.plan,
      tasks,
      previousCli: conversation.parent.cli,
      previousModel: conversation.parent.model,
      handedOffAt: Date.now(),
      note,
    });
  }
  handoffCandidate(conversationId: string): Response<Candidate> {
    const conversation = this.#conversations.get(conversationId);
    if (!conversation) return failure("invalid_request");
    const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
    if (!team) return failure("invalid_request");
    return succeeded(defaultHandoffCandidate(team, conversation));
  }
  async handoff(
    context: StoreContext,
    params: TeamParamsByMethod["team.handoff"],
  ): Promise<Response<TeamHandoffResult>> {
    const { conversationId, expectedTerminalId: previousTerminalId } = params;
    const prior =
      this.store.terminalOperationResult<TeamHandoffResult>(context);
    if (prior) return succeeded(prior);
    const conversation = this.#conversations.get(conversationId);
    if (!conversation) return failure("invalid_request");
    if (
      conversation.terminalId !== previousTerminalId ||
      this.#closing.has(conversationId) ||
      this.#handoffs.has(conversationId)
    )
      return failure("file_conflict");
    const previous = this.store.terminalSummary(previousTerminalId);
    const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
    if (!previous || !team) return failure("invalid_request");
    const parent =
      params.candidate ?? defaultHandoffCandidate(team, conversation);
    const parentRouteId = randomUUID();
    const previousRouteId = conversation.parentRouteId ?? conversation.id;
    const older = conversation.previousParentTerminalId;
    const notices: (() => void)[] = [];
    this.#handoffs.set(conversationId, notices);
    return this.#run(async () => {
      let started: string | undefined;
      let committed = false;
      const close = (id: string) =>
        this.terminals.closeTerminal(
          { ...context, operationId: randomUUID() },
          id,
          true,
        );
      try {
        if (
          !parent.cli ||
          !(await this.terminals.cliDefinitionIds()).has(parent.cli)
        )
          return failure("invalid_request");
        const { file, options } = await this.#parentOptions(
          { conversation: conversationId, parentRouteId },
          team,
          parent,
          {
            file: "handoff.md",
            text: this.#handoffText(conversation, params.note),
          },
        );
        const launch = await this.terminals.createTerminal(
          context,
          conversation.cwd,
          undefined,
          parent.cli,
          { ...options, handoff: true },
        );
        if (!launch.ok) return launch;
        started = launch.result.terminal.id;
        // A close on another device can finish while the new PTY starts.
        if (
          this.#conversations.get(conversationId) !== conversation ||
          !this.store.terminalSummary(previousTerminalId)
        )
          return failure("invalid_request");
        const previousScreenAvailable =
          this.store.hasTerminalSnapshot(previousTerminalId);
        const next = {
          ...conversation,
          terminalId: started,
          parent,
          parentRouteId,
          teamVersion: team.version,
          instructionFile: file,
          startedAt: conversation.startedAt ?? previous.createdAt,
          previousParentTerminalId: previousScreenAvailable
            ? previousTerminalId
            : undefined,
        };
        const result = this.store.transaction(() => {
          this.store.putTeamConversation(next);
          this.store.transferTerminalDisplayNumber(
            previousTerminalId,
            next.terminalId,
          );
          this.store.setLastUsedCli(parent.cli);
          const result = {
            conversationId,
            previousTerminalId,
            terminal: this.terminals.summary(next.terminalId)!,
            previousScreenAvailable,
          };
          this.store.saveTerminalOperationResult(context, result);
          return result;
        });
        Object.assign(conversation, next);
        committed = true;
        this.terminals.revokeOfficialNotify(previousTerminalId);
        this.terminals.commandSessionEnded(previousTerminalId, "replaced");
        // Clients must swap tabs before the old Terminal becomes read-only.
        this.publish({ type: "team.handedOff", ...result });
        this.publish({
          type: "teams.children",
          ...this.listChildren({ conversation: conversationId }),
        });
        await this.terminals.retireCommand(previousRouteId);
        await this.terminals.stopTeamTerminal(previousTerminalId);
        this.store.transaction(() => {
          saveTerminalScreen(this.store, previousTerminalId);
          this.store.removeTerminal(previousTerminalId);
          if (older) this.store.deleteFinalScreen(older);
        });
        await this.terminals.releaseTerminal(previousTerminalId);
        if (older && this.store.terminalSummary(older)) await close(older);
        return succeeded(result);
      } catch {
        return failure("internal_error");
      } finally {
        if (!committed) {
          await this.terminals.retireCommand(parentRouteId);
          if (started) await close(started).catch(() => {});
          await rm(
            join(this.root, "team-files", conversationId, parentRouteId),
            { recursive: true, force: true },
          ).catch(() => {});
        }
        this.#handoffs.delete(conversationId);
        for (const deliver of notices) deliver();
        this.conditionsChanged();
      }
    }, conversationId);
  }
  #child(caller: Caller, id: string): TeamChild {
    const child = this.#children.get(id);
    if (!child || child.conversation !== caller.conversation)
      throw new Error("Child does not belong to this conversation.");
    return child;
  }
  #conversation(id: string): TeamConversation {
    const c = this.#conversations.get(id);
    if (!c) throw new Error("Team conversation does not exist.");
    return c;
  }
  async #record(
    child: TeamChild,
    event: Omit<
      NewTaskEvent,
      "childId" | "taskId" | "conversationId" | "sender"
    >,
    commit: (file: string, eventId: string) => void,
    beforePublish?: () => Promise<void>,
  ) {
    const { eventId } = await this.store.createEventWithFiles(
      {
        taskId: child.task,
        conversationId: child.conversation,
        childId: child.id,
        sender:
          event.kind === "report" || event.kind === "question"
            ? "child"
            : "orchestrator",
        candidate: child.candidate,
        difficulty: child.difficulty,
        ...event,
      },
      (record) => {
        const key = record.files.find(
          (f) => f.role === "message",
        )?.storage_rel_path;
        commit(key ? join(this.root, "team-files", key) : "", record.eventId);
      },
      beforePublish,
    );
    this.#eventsChanged(child.task, child.conversation);
    return eventId;
  }
  async #input(child: TeamChild, body: string) {
    const at = Date.now();
    await this.#record(
      child,
      {
        kind: "input",
        at,
        inputIndex: child.inputs?.length ?? 0,
        deliveryStatus: "delivered",
        recipientChildId: child.id,
      },
      () => {
        (child.inputs ??= []).push({ at, body });
        this.#storeChild(child);
      },
    );
    if (child.parentNoticePending) this.#clearParentNotice(child);
    this.#publishChild(child);
  }
  #cancelPending(child: TeamChild) {
    if (child.assignmentEventId)
      this.store.updateEventDelivery(child.assignmentEventId, "cancelled");
    for (const file of child.pendingMessageFiles ?? []) {
      const event = this.store.messageReference(child.task, file);
      if (event) this.store.updateEventDelivery(event.eventId, "cancelled");
    }
    child.pendingMessageFiles = undefined;
    child.pendingDeliveryIds = undefined;
    child.assignmentEventId = undefined;
    child.assignmentFiles = undefined;
    child.resumeFile = undefined;
    child.parentNoticeDeliveryId = undefined;
    child.parentNoticeNeedsResume = undefined;
    child.parentNoticePending = undefined;
    this.store.updateParentNoticePending(child.id, false);
  }
  async #execute(
    caller: Caller,
    command: TeamCommand,
    session?: string,
    commandSessionId?: string,
  ): Promise<CommandResult> {
    if (this.#closed) throw new Error("Host is stopping.");
    const conversation = this.#conversation(caller.conversation);
    const active =
      commandSessionId &&
      this.terminals.resolveCommandSession(commandSessionId);
    if (commandSessionId && !active)
      throw new Error("The CLI that called iori has ended.");
    if (
      !caller.child &&
      (this.#closing.has(conversation.id) ||
        !this.store.terminalSummary(conversation.terminalId))
    )
      throw new Error("This parent session has ended.");
    if (!caller.child && caller.parentRouteId !== conversation.parentRouteId)
      throw new Error("This parent session has ended.");
    if (caller.child) {
      const child = this.#child(caller, caller.child);
      const checkSession = () => {
        if (
          child.state === "finished" ||
          child.state === "stopped" ||
          child.worktreeRemoved ||
          !session ||
          session !== this.#deliveryDirectories.get(child.id)
        )
          throw new Error("This child session has ended.");
      };
      checkSession();
      if (command.kind === "read") {
        if (command.child !== undefined && command.child !== child.id)
          throw new Error("Children can only read their own task.");
        return readMessages(this.store, child, command, true, session);
      }
      if (command.kind !== "report" && command.kind !== "ask")
        throw new Error("Only the parent can use this command.");
      await this.#measureChild(child);
      const now = Date.now();
      const eventId = await this.#record(
        child,
        {
          kind: command.kind === "report" ? "report" : "question",
          at: now,
          parentNoticePending: true,
          files: messageFiles(command.body, command.attachments),
        },
        (file) => {
          checkSession();
          delete child.parentResponse;
          child.parentNoticePending = true;
          delete child.parentNoticeDeliveryId;
          child.parentNoticeNeedsResume = true;
          if (command.kind === "report") {
            child.reportFiles.push(file);
            child.latestReportFile = file;
            child.reportedAt = now;
            child.state = "reported";
          } else {
            child.questionFiles.push(file);
            child.questionedAt = now;
            child.state = "question";
            const task = this.#tasks.get(child.task)!;
            task.questions++;
            this.store.putTeamTask(task);
          }
          this.#storeChild(child);
        },
      );
      if (command.kind === "report") {
        const terminalId = active ? active.terminalId : child.terminalId;
        if (terminalId)
          this.terminals.commandSessionEnded(
            terminalId,
            "reported",
            commandSessionId,
          );
      }
      if (this.#checkBaselines.has(child.id)) {
        this.#checkBaselines.set(child.id, now);
        this.#scheduleCheckIn();
      }
      this.#publishChild(child);
      await this.#notice(
        child,
        command.kind === "report" ? "reported" : "asked a question",
      );
      return ok(
        command.kind === "ask"
          ? `Question sent. The answer will arrive in this CLI screen. Message ${eventId}.`
          : `Report sent. Stay available for the parent's decision. Message ${eventId}.`,
        { eventId },
      );
    }
    if (command.kind === "report" || command.kind === "ask")
      throw new Error("Only a child can use this command.");
    if (command.kind === "plan") {
      const current: ConversationPlan = conversation.plan ?? {
        tasks: [],
        activity: [],
      };
      const { plan, text } = applyPlanCommand(current, command, Date.now());
      if (plan !== current) {
        conversation.plan = plan;
        this.#planRevisions.set(
          conversation.id,
          (this.#planRevisions.get(conversation.id) ?? 0) + 1,
        );
        this.store.putTeamConversation(conversation);
        if (
          (plan.goal ?? "") !== (current.goal ?? "") ||
          planSummaryChanged(current, plan)
        )
          this.terminals.refreshSummary(conversation.terminalId);
      }
      return ok(text, plan);
    }
    if (command.kind === "delegate") {
      let repository: TeamChild["repository"];
      if (command.repo !== undefined) {
        if (command.worktree === "parent")
          throw new Error("--repo cannot be used with --worktree parent.");
        const target = await discoverRepository(
          resolve(conversation.cwd, command.repo),
        );
        if (command.worktree === "new" && !(await hasHead(target.root)))
          throw new Error(NO_COMMITS_FOR_NEW_WORKTREE);
        const { mainPath } = await worktreeOptions(target.root);
        const parent = await discoverRepository(conversation.cwd).catch(
          () => undefined,
        );
        repository = {
          mainPath,
          commonDir: target.commonDir,
          name: basename(mainPath),
          external: parent?.commonDir !== target.commonDir,
        };
      } else if (command.worktree === "new") {
        const parent = await discoverRepository(conversation.cwd).catch(
          (error) => {
            if ((error as { code?: string }).code === "not_git_repository")
              return undefined;
            throw error;
          },
        );
        if (parent && !(await hasHead(parent.root)))
          throw new Error(NO_COMMITS_FOR_NEW_WORKTREE);
      }
      // Check named targets before changing the task, even if allocation must wait.
      if (this.#removingWorktrees.size && command.worktree !== "new") {
        const cwd = await childWorktree(
          conversation.cwd,
          command.worktree,
          command.title,
          repository?.mainPath,
        );
        this.#checkWorktreeAvailable(cwd);
      }
      if (
        command.plan !== undefined &&
        !conversation.plan?.tasks.some((task) => task.number === command.plan)
      )
        throw new Error("Plan task does not exist. Read iori plan show.");
      const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
      const role = team?.roles.find(
        (r) => r.name === command.role || r.id === command.role,
      );
      if (!role)
        throw new Error(
          "Role is absent. Edit the team or choose an existing role.",
        );
      const existing = command.continuation
        ? this.#tasks.get(command.continuation)
        : undefined;
      if (
        command.continuation &&
        existing?.conversation !== caller.conversation
      )
        throw new Error("Task does not belong to this conversation.");
      const current = this.#children.get(existing?.currentChild ?? "");
      const enqueue = async () => {
        const task: TeamTask = {
          ...(existing ?? {
            id: randomUUID(),
            conversation: caller.conversation,
            revisions: [],
            questions: 0,
          }),
          roleId: role.id,
          difficulty: role.split ? command.difficulty : "medium",
          plan: command.plan ?? existing?.plan,
          decision: undefined,
          reason: undefined,
          decidedAt: undefined,
        };
        return this.#enqueue(
          task,
          command.title,
          role.id,
          command.worktree,
          repository,
          command,
          current,
        );
      };
      const { child, eventId } = current
        ? await this.#run(enqueue, current.id)
        : await enqueue();
      const task = this.#tasks.get(child.task)!;
      const previousPlan = conversation.plan;
      const plan = startPlanTask(previousPlan, command.plan, Date.now());
      if (plan !== conversation.plan) {
        conversation.plan = plan;
        this.store.putTeamConversation(conversation);
        if (planSummaryChanged(previousPlan, plan))
          this.terminals.refreshSummary(conversation.terminalId);
      }
      this.#delegating.add(child.id);
      try {
        this.conditionsChanged();
        // Assignment never waits for this command's #run queue or child startup.
        await this.#allocation;
        if (child.waiting === "candidates") {
          child.parentCandidateNoticeSent = true;
          this.#saveChild(child);
        }
      } finally {
        this.#delegating.delete(child.id);
      }
      const state = this.#replyState(child);
      return ok(
        `Child ${child.id}; task ${task.id}; ${state}${child.waiting ? ` (${child.waiting})` : ""}. Message ${eventId}.`,
        {
          child: child.id,
          task: task.id,
          eventId,
          state,
          ...(child.waiting ? { waiting: child.waiting } : {}),
        },
      );
    }
    if (command.kind === "tasks") {
      const children = [
        ...(this.#conversationChildren.get(caller.conversation) ?? []),
      ].map((id) => this.#children.get(id)!);
      const data = children.map((c) => {
        const stalled =
          c.terminalId && this.terminals.stalledInfo(c.terminalId);
        const checkIn = this.#checkIns.get(c.id);
        return {
          child: c.id,
          task: c.task,
          ...(this.#tasks.get(c.task)?.plan === undefined
            ? {}
            : { plan: this.#tasks.get(c.task)!.plan }),
          title: c.title,
          role: c.role?.name ?? c.roleId,
          state: this.#replyState(c),
          ...(c.state === "running" && c.parentResponse === "unreported"
            ? { waiting: "report", waitingReasons: [{ reason: "no_report" }] }
            : c.waiting
              ? {
                  waiting: c.waiting,
                  waitingReasons: c.waitingReasons,
                  ...(c.waiting === "capacity" && c.capacityReasons
                    ? { capacityReasons: c.capacityReasons }
                    : {}),
                }
              : {}),
          ...(c.stoppedBy ? { stoppedBy: c.stoppedBy } : {}),
          ...(c.candidate ? { candidate: c.candidate } : {}),
          ...(c.cwd ? { cwd: c.cwd } : {}),
          ...(c.terminalId ? { terminal: c.terminalId } : {}),
          ...(c.terminalId &&
          this.terminals.summary(c.terminalId)?.cliStatus?.backgroundTasks
            ?.length
            ? {
                backgroundTasks: this.terminals.summary(c.terminalId)!
                  .cliStatus!.backgroundTasks,
              }
            : {}),
          ...(c.state === "failed" && c.cliError && { cliError: true }),
          ...(stalled && { stalled }),
          ...(checkIn && { checkIn }),
          ...(c.failure ? { failure: c.failure } : {}),
          ...(c.userInput ? { userInput: true } : {}),
          ...(c.pendingMessageFiles?.length
            ? { pendingMessages: c.pendingMessageFiles.length }
            : {}),
          ...(c.parentNoticePending ? { parentNoticePending: true } : {}),
          latestEventId: this.store.latestChildMessage(c.id),
          unansweredQuestions: this.store.openQuestions(c.task, c.id).length,
          record: {
            ...this.#tasks.get(c.task),
            revisions: this.#tasks.get(c.task)?.revisions.map((r) => ({
              at: r.at,
              candidate: r.candidate,
              child: r.child,
            })),
          },
        };
      });
      const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
      const result = {
        roles:
          team?.roles.map((role) => ({
            id: role.id,
            name: role.name,
            when: role.when,
          })) ?? [],
        children: data,
      };
      // This response is the parent's acknowledgement of the pending notices.
      this.terminals.cancelParentNotices(conversation.terminalId);
      for (const child of children) {
        this.#checkIns.delete(child.id);
        if (child.parentNoticePending) this.#clearParentNotice(child);
      }
      return ok(JSON.stringify(result, null, 2), result);
    }
    const child = this.#child(
      caller,
      (command as Extract<TeamCommand, { child: string }>).child,
    );
    if (command.kind === "read") {
      const result = await readMessages(
        this.store,
        child,
        command,
        false,
        session,
      );
      if (child.parentNoticePending) this.#clearParentNotice(child);
      return result;
    }
    if (command.kind === "screen") {
      if (!child.terminalId)
        throw new Error("Child terminal has not started yet.");
      const lines = await this.terminals.visibleScreenLines(child.terminalId);
      if (lines === undefined)
        throw new Error("Child screen is not available.");
      return ok(lines.join("\n"), { child: child.id, lines });
    }
    if (child.state === "finished")
      throw new Error(
        "Child is finished. Delegate a continuation using its task ID.",
      );
    if (this.#closingChildren.has(child.id))
      throw new Error("Team conversation is changing.");
    if (command.kind === "stop") {
      await this.#stopChild(child, "parent");
      this.conditionsChanged();
      return ok("Child stopped by parent.");
    }
    if (command.kind === "interrupt") {
      if (!child.terminalId || !this.terminals.isCliRunning(child.terminalId)) {
        throw new Error(
          child.state === "stopped"
            ? "Child is stopped. Send a message to resume it."
            : "Child is not running.",
        );
      }
      const cliId =
        child.candidate?.cli ??
        this.terminals.summary(child.terminalId)?.cli?.id;
      const mode =
        cliDefinitions.find((definition) => definition.id === cliId)
          ?.interrupt ?? "esc";
      const { sequence, keyName } = interruptKeys[mode];
      const sent = await this.terminals.sendCliInput(child.terminalId, {
        sequence,
      });
      if (!sent) throw new Error("Child is not running.");
      if (mode === "separate-esc") {
        // OpenCode merged consecutive writes; 50ms separated them in the
        // compatibility monitor. Leave margin for a slower terminal.
        await new Promise((resolve) => setTimeout(resolve, 100));
        const secondSent = await this.terminals.sendCliInput(child.terminalId, {
          sequence,
        });
        if (!secondSent) throw new Error("Child is not running.");
      }
      await this.#input(child, keyName);
      return ok("Interrupt sent to the child's CLI screen.");
    }
    if (command.kind === "input") {
      const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
      if (team?.parentInput !== true)
        throw new Error(
          "Parent input to children is off in this team's settings. Ask the user to answer on the child's screen.",
        );
      if (!child.terminalId || !this.terminals.isCliRunning(child.terminalId)) {
        throw new Error(
          child.state === "stopped"
            ? "Child is stopped. Send a message to resume it."
            : "Child is not running.",
        );
      }
      const sent = await this.terminals.sendCliInput(
        child.terminalId,
        command.key !== undefined
          ? { key: command.key }
          : { text: command.text!, enter: command.enter },
      );
      if (!sent) throw new Error("Child is not running.");
      await this.#input(child, command.key ?? command.text!);
      return ok("Input sent to the child's CLI screen.");
    }
    if (command.kind === "send" && child.worktreeRemoved)
      throw new Error(
        "No child session to resume. Delegate a continuation using its task ID.",
      );
    if (command.kind === "send") return this.#send(child, command);
    if (command.kind === "finish") {
      const task = this.#tasks.get(child.task)!;
      if (child.pendingWorktree && !this.#startups.has(child)) {
        await this.#recoverChildWorktree(child);
        this.#saveChild(child);
      }
      let branchNote: string | undefined;
      if (command.worktree === "remove" && !child.worktreeRemoved) {
        if (!child.cwd || child.createdWorktree !== child.cwd)
          throw new Error(
            "Only a worktree created by iori for this child can be removed. Use --worktree keep.",
          );
        const others = [...this.#children.values()].filter(
          (other) =>
            other !== child &&
            !other.worktreeRemoved &&
            other.cwd === child.cwd,
        );
        if (
          others.some(
            (other) =>
              other.state === "waiting" ||
              this.terminals.isCliRunning(other.terminalId ?? ""),
          )
        )
          throw new Error(
            "Another child uses this worktree. Use --worktree keep.",
          );
        const otherTerminals = this.store
          .listTerminals()
          .filter(
            (terminal) =>
              terminal.id !== child.terminalId &&
              relative(
                this.store.terminalWorktree(terminal.id) ?? terminal.cwd,
                child.cwd!,
              ) === "",
          );
        for (const terminal of otherTerminals)
          if (
            this.store.teamConversationByTerminal(terminal.id) ||
            this.terminals.isCliRunning(terminal.id) ||
            (await this.terminals.shellActivity(terminal.id)).busy
          )
            throw new Error(
              "A Terminal opened in this worktree is still running. Use --worktree keep.",
            );
        // Dirty refusal is determined by Git before stopping the child. Explicit
        // discard is recorded in the child's instruction history as well.
        const repository = child.repository?.mainPath ?? conversation.cwd;
        const residual = await isResidualChildWorktree(repository, child.cwd);
        if (!residual) {
          const status = await collectGit(child.cwd, [
            "status",
            "--porcelain",
            "-z",
          ]);
          if (status.stdout.length && !command.discard)
            throw new Error(
              "Worktree has uncommitted or untracked changes. Use keep, or explicitly --discard if authorized (--discard also deletes a branch with unmerged commits).",
            );
        }
        if (command.discard) {
          const message =
            "Parent explicitly requested removal including uncommitted and untracked changes.";
          const file = await this.#file(
            child.id,
            `discard-${randomUUID()}.md`,
            message,
          );
          child.messageFiles ??= [];
          child.messageFiles.push(file);
          if (child.terminalId && this.terminals.isCliRunning(child.terminalId))
            await this.terminals.sendLine(
              child.terminalId,
              `[iori] ${message}`,
              undefined,
              undefined,
              { kind: "request", createdAt: Date.now() },
            );
        }
        for (const terminal of otherTerminals) {
          if (
            this.store.teamChildIdentityByTerminal(terminal.id) ||
            this.store.isPreviousParent(terminal.id)
          )
            continue;
          await this.terminals.stopTeamTerminal(terminal.id);
          const result = await this.terminals.closeTerminal(
            {
              clientPublicKey: `team:${child.conversation}`,
              operationId: randomUUID(),
            },
            terminal.id,
            true,
          );
          if (!result.ok) throw new Error("Could not stop a Terminal.");
        }
        // As with sidebar removal, stop watching this child's worktree
        // folder (and its Git folder) before Git deletes it. Only this
        // child's watches are stopped.
        const finishWatches: Array<(restore: boolean) => void> = [];
        finishWatches.push(await stopWatchingPath(child.cwd));
        if (!residual)
          finishWatches.push(
            await stopWatchingPath(await worktreeDirectory(child.cwd)),
          );
        if (!residual && command.decision === "accept") {
          const head = await collectGit(
            child.cwd,
            ["rev-parse", "HEAD"],
            undefined,
            [0, 1],
          )
            .then((result) =>
              result.code === 0 ? result.stdout.toString("utf8").trim() : "",
            )
            .catch(() => "");
          if (head) await recordWorktreeAccepted(child.cwd, head);
        }
        try {
          const runRemove = async () => {
            // Keep the stopped terminals available for resume if removal fails.
            if (child.terminalId) await this.#stopChild(child, "parent");
            await this.#stopGroup(others, []);
            if (!residual)
              await this.#measureBeforeRemoval(child.cwd!, [child, ...others]);
            if (command.skipRemoveCommand) return;
            const root =
              child.repository?.mainPath ??
              (await worktreeOptions(repository)).mainPath;
            const script = this.store.worktreeRemoveCommand(root);
            if (script.trim())
              await runWorktreeRemoveCommand(
                this.store,
                child.cwd!,
                root,
                script,
              );
          };
          if (residual) {
            await runRemove();
            await removeRemainingWorktreeFolder(child.cwd);
          } else
            branchNote = await removeChildWorktree(
              repository,
              child.cwd,
              command.discard,
              child.createdBranch,
              runRemove,
            );
          this.store.releaseWorktreePort(child.cwd);
          await this.store.onWorktreeRemoved?.(child.cwd);
          await this.store.workspaceIndex?.refresh(repository);
        } catch (error) {
          const remains = await lstat(child.cwd).then(
            () => true,
            () => false,
          );
          for (const finish of finishWatches) finish(remains);
          if (error instanceof RemoveCommandError) {
            const output = Buffer.from(error.failure.output ?? "");
            let start = Math.max(0, output.length - 4096);
            // Do not split a UTF-8 character at the beginning of the tail.
            while (start < output.length && (output[start]! & 0xc0) === 0x80)
              start++;
            const tail = output.subarray(start).toString();
            throw new Error(error.message + (tail ? "\n" + tail : ""));
          }
          throw error;
        }
        for (const finish of finishWatches) finish(false);
        child.worktreeRemoved = true;
        await this.#archiveGroup(others, [], true);
      } else if (child.terminalId) {
        await this.#measureChild(child);
        await this.terminals.stopTeamTerminal(child.terminalId);
      }
      if (child.terminalId)
        void this.terminals.releaseSessionTokens(child.terminalId);
      // Accepting means the parent took in this work: a child worktree that
      // still stands where it stood then counts as merged from now on.
      if (
        command.decision === "accept" &&
        child.cwd &&
        child.createdWorktree === child.cwd &&
        !child.worktreeRemoved
      ) {
        const head = await collectGit(
          child.cwd,
          ["rev-parse", "HEAD"],
          undefined,
          [0, 1],
        )
          .then((result) =>
            result.code === 0 ? result.stdout.toString("utf8").trim() : "",
          )
          .catch(() => "");
        if (head) await recordWorktreeAccepted(child.cwd, head);
        await this.store.workspaceIndex?.refresh(child.cwd, false);
      }
      this.#elapsed(child);
      this.#measureWork(child);
      const finished: TeamChild = {
        ...child,
        state: "finished",
        decision: command.decision,
        reason: command.reason,
        decidedAt: Date.now(),
      };
      delete finished.capacityReasons;
      const decided = { ...task };
      if (task.currentChild === child.id) {
        decided.decision = finished.decision;
        decided.reason = finished.reason;
        decided.decidedAt = finished.decidedAt;
        decided.changes = child.changes;
        const runs = [...this.#children.values()].filter(
          (c) => c.task === task.id,
        );
        const measured = runs.flatMap((c) =>
          c.elapsedMs === undefined ? [] : [c.elapsedMs],
        );
        decided.elapsedMs =
          !runs.some((c) => c.elapsedUnavailable) && measured.length
            ? measured.reduce((sum, value) => sum + value, 0)
            : undefined;
      }
      await this.#record(
        child,
        { kind: "decision", at: finished.decidedAt },
        () => {
          this.#cancelPending(finished);
          if (child.terminalId)
            saveTerminalScreen(this.store, child.terminalId, finished);
          this.store.putTeamChild(finished);
          this.store.putTeamTask(decided);
          if (child.terminalId) this.store.removeTerminal(child.terminalId);
        },
      );
      Object.assign(child, finished);
      Object.assign(task, decided);
      this.#storedChildren.set(child.id, JSON.stringify(child));
      this.#publishChild(child);
      this.#dispose(child.id);
      if (child.terminalId) {
        this.#terminalChildren.delete(child.terminalId);
        await this.terminals.releaseTerminal(child.terminalId);
      }
      this.conditionsChanged();
      const planTask = conversation.plan?.tasks.find(
        (entry) => entry.number === task.plan,
      );
      const reminder =
        planTask &&
        (planTask.state === "pending" || planTask.state === "in_progress")
          ? `\nPlan task ${planTask.number} is still ${planTask.state}. Update it with iori plan update ${planTask.number} --state done when the work is complete.`
          : "";
      const branchText = branchNote ? ` ${branchNote}` : "";
      return ok(
        `Child finished: ${command.decision}. ${command.reason}${branchText}${reminder}`,
      );
    }
    throw new Error("Unsupported command.");
  }
  #cancelUnresumable(child: TeamChild) {
    if (child.terminalId && this.store.terminalSummary(child.terminalId))
      return;
    if (!child.assignmentEventId && !child.pendingMessageFiles?.length) return;
    this.store.transaction(() => {
      this.#cancelPending(child);
      this.#storeChild(child);
    });
    this.#eventsChanged(child.task, child.conversation);
  }
  async #stopChild(
    child: TeamChild,
    stoppedBy: "parent" | "user",
    transferring = false,
  ): Promise<void> {
    if (!transferring) this.#cancelUnresumable(child);
    const alreadyStopped = child.state === "stopped";
    child.state = "stopped";
    if (!alreadyStopped) child.stoppedBy = stoppedBy;
    delete child.waiting;
    delete child.waitingReasons;
    delete child.capacityReasons;
    await this.#measureChild(child);
    this.#elapsed(child);
    this.#saveChild(child);
    if (child.terminalId)
      await this.terminals.stopTeamTerminal(child.terminalId);
    this.#dispose(child.id);
  }
  async #enqueue(
    task: TeamTask,
    title: string,
    roleId: string,
    worktree: string,
    repository: TeamChild["repository"],
    command: Extract<TeamCommand, { kind: "delegate" | "send" }> | undefined,
    previous?: TeamChild,
  ) {
    const id = randomUUID();
    const child: TeamChild = {
      id,
      task: task.id,
      conversation: task.conversation,
      title,
      roleId,
      roleName: this.store
        .readTeamCurrent(this.#conversation(task.conversation).teamId)
        ?.saved.roles.find((r) => r.id === roleId)?.name,
      difficulty:
        command?.kind === "delegate" ? task.difficulty : previous!.difficulty,
      worktree,
      repository,
      requestFile: previous?.requestFile ?? "",
      handoffFrom: previous?.id,
      previousWorker: previous && predecessor(previous),
      latestAnswerFile:
        previous?.latestAnswerFile ??
        previous?.messageFiles?.findLast((f) =>
          basename(f).startsWith("answer-"),
        ),
      latestReportFile:
        previous?.latestReportFile ?? previous?.reportFiles.at(-1),
      ...(command?.kind === "delegate" && command.skipCandidate
        ? { skipCandidate: true }
        : {}),
      reportFiles: [],
      questionFiles: [],
      state: "waiting",
      createdAt: Date.now(),
      workMs: 0,
      parentCandidateNoticeSent: false,
    };
    const send = command?.kind === "send" ? command : undefined;
    const eventId = await this.#record(
      send ? previous! : child,
      {
        kind: send?.type ?? (previous ? "handoff" : "delegated"),
        at: child.createdAt,
        handoffFromChildId: previous?.id,
        recipientChildId: id,
        deliveryStatus: "pending",
        files: command ? messageFiles(command.body, command.attachments) : [],
      },
      (file, eventId) => {
        if (previous) {
          const pending = new Set(previous.pendingMessageFiles);
          if (previous.state !== "finished") {
            for (const instruction of this.store.undeliveredInstructions(
              task.id,
              previous.id,
            )) {
              pending.add(instruction.path);
              this.store.updateEventDelivery(instruction.eventId, "pending");
              if (instruction.eventId === previous.assignmentEventId)
                delete previous.assignmentEventId;
            }
          }
          if (pending.size) child.pendingMessageFiles = [...pending];
          delete previous.pendingMessageFiles;
          if (send) {
            (previous.messageFiles ??= []).push(file);
            (child.pendingMessageFiles ??= []).push(file);
            if (send.type === "revise")
              task.revisions.push({
                child: previous.id,
                candidate: previous.candidate,
                at: child.createdAt,
                file,
              });
          }
          this.#cancelPending(previous);
          this.#storeChild(previous);
        }
        if (!send && file) child.requestFile = file;
        child.assignmentEventId = eventId;
        task.currentChild = id;
        this.store.putTeamTask(task);
        this.store.putTeamChild(child);
      },
      previous
        ? async () => {
            if (previous.state !== "finished" && previous.state !== "stopped")
              await this.#stopChild(previous, "parent", true);
          }
        : undefined,
    );
    this.#tasks.set(task.id, task);
    this.#children.set(id, child);
    this.#storedChildren.set(id, JSON.stringify(child));
    this.#saveChild(child);
    return { child, eventId };
  }
  async #drain(): Promise<void> {
    if (this.#closed) return;
    const queued = [...this.#children.values()]
      .filter((c) => c.state === "waiting" && !this.#startups.has(c))
      .sort(creationOrder);
    if (!queued.length) return;
    const clis = await this.terminals.listClis("assignment");
    if (!clis.ok) return;
    const available = new Set(
      clis.result.clis.filter((cli) => !cli.missing).map((cli) => cli.id),
    );
    for (const child of queued) {
      if (this.#closed) return;
      if (child.state !== "waiting" || this.#startups.has(child)) continue;
      const conversation = this.#conversation(child.conversation);
      if (
        this.#closing.has(conversation.id) ||
        this.#closingChildren.has(child.id) ||
        this.#handoffs.has(conversation.id)
      )
        continue;
      if (!this.terminals.isCliRunning(conversation.terminalId)) {
        child.state = "stopped";
        child.stoppedBy = "parent_exit";
        this.#cancelUnresumable(child);
        delete child.waiting;
        delete child.capacityReasons;
        this.#saveChild(child);
        continue;
      }
      const team = this.store.readTeamCurrent(conversation.teamId)?.saved;
      const role = assignmentRole(
        child,
        team?.roles.find((r) => r.id === child.roleId),
      );
      // Reserve slots as soon as assignment succeeds, before worktree/CLI IO.
      // Once the PTY exists runningClis already counts it.
      const running = this.terminals.runningClis();
      for (const starting of this.#startups.keys()) {
        if (
          (starting.state === "waiting" ||
            this.#creatingTerminals.has(starting)) &&
          starting.candidate &&
          !this.terminals.isCliRunning(starting.terminalId ?? "")
        ) {
          running.push({
            cli: starting.candidate.cli,
            model: starting.candidate.model,
            conversation: starting.conversation,
            role: starting.roleId,
            isChild: true,
          });
        }
      }
      // A resumed child keeps its own candidate. A child continued with
      // --skip-candidate skips every assignment already made in the task; other
      // new children skip assignments that failed with a CLI error, until the
      // team changes them.
      const failures = child.resumeFile
        ? []
        : [...this.#children.values()].flatMap((other) =>
            other.task === child.task &&
            other.id !== child.id &&
            other.candidate &&
            (child.skipCandidate || other.cliError)
              ? [other.candidate]
              : [],
          );
      const candidates = role
        ? roleCandidates(role, child.difficulty, team?.parent)
        : [];
      const failed = new Set(
        candidates
          .filter((candidate) =>
            failures.some((assignment) =>
              sameAssignment(assignedCandidate(candidate), assignment),
            ),
          )
          .map((candidate) => candidate.id),
      );
      const allocation = role
        ? chooseCandidate(
            role,
            child.difficulty,
            available,
            running,
            this.store.teamSettings(),
            conversation.id,
            this.terminals.cliUsage(),
            failed,
            this.terminals.initialUsagePending(),
            team?.parent,
            undefined,
            this.terminals.usageContext(),
          )
        : {
            waiting: "candidates" as const,
            waitingReasons: [{ reason: "role_removed" as const }],
          };
      if (!allocation.candidate || !role || !team) {
        child.waiting = allocation.waiting;
        child.waitingReasons = allocation.waitingReasons ?? [];
        if (child.waiting === "capacity")
          child.capacityReasons = allocation.capacityReasons ?? [];
        else delete child.capacityReasons;
        if (child.waiting === "candidates") {
          const alreadySentToParent =
            child.parentCandidateNoticeSent ?? child.notified === true;
          child.notified = true;
          if (!this.#delegating.has(child.id) && !alreadySentToParent) {
            child.parentCandidateNoticeSent = true;
            // A terminal notice uses the same one-line delivery as child events.
            // OS notification integration is separate from the CLI's own hooks.
            const id = `parent-notice:${child.id}:${randomUUID()}`;
            this.#pendingNotice(child, id);
            await this.terminals
              .sendLine(
                conversation.terminalId,
                `[iori] No available candidate for this delegation. Edit the team, then run iori tasks.`,
                () => this.#noticeDelivered([child], id),
                id,
                {
                  kind: "no_candidate",
                  roleName: child.role?.name ?? child.roleName,
                  title: child.title,
                  createdAt: Date.now(),
                },
              )
              .catch(() => {});
          }
        }
        this.#saveChild(child);
        continue;
      }
      if (!child.resumeFile) {
        child.role = role;
        const cliName =
          allocation.candidate.cliName ||
          cliDefinitions.find((cli) => cli.id === allocation.candidate!.cli)
            ?.name;
        child.candidate = assignedCandidate({
          ...allocation.candidate,
          ...(cliName ? { cliName } : {}),
        });
        child.teamVersion = team.version;
      }
      delete child.waiting;
      delete child.waitingReasons;
      delete child.capacityReasons;
      this.#cliStates.delete(child.id);
      this.#storeChild(child);
      // Reserve before publishing or starting IO. Only the allocation pass is serial.
      const startup = Promise.resolve()
        .then(() => this.#startChild(child))
        .catch(() => {})
        .finally(() => {
          this.#startups.delete(child);
          this.conditionsChanged();
        });
      this.#startups.set(child, startup);
      this.#publishChild(child);
    }
  }
  async #recoverChildWorktree(
    child: TeamChild,
    creationFailed = false,
  ): Promise<void> {
    const plan = child.pendingWorktree;
    if (!plan) return;
    const repository =
      child.repository?.mainPath ?? this.#conversation(child.conversation).cwd;
    const entries = await inventory(repository).catch(() => undefined);
    if (!entries) return;
    if (
      entries
        .slice(1)
        .some(
          (entry) =>
            relative(entry.path, plan.path) === "" &&
            entry.branch === plan.branch,
        )
    ) {
      child.cwd = plan.path;
      child.createdWorktree = plan.path;
      child.createdBranch = plan.branch;
      delete child.pendingWorktree;
    } else if (creationFailed) {
      // Git returned and did not register the planned worktree. After a
      // restart it may still be running, so retain the plan until verified.
      delete child.pendingWorktree;
    }
  }

  async #startChild(child: TeamChild): Promise<void> {
    if (this.#closed || child.state !== "waiting") return;
    const conversation = this.#conversation(child.conversation);
    const task = this.#tasks.get(child.task)!;
    let hiddenWorktree: string | undefined;
    const revealWorktree = () => {
      if (hiddenWorktree === undefined) return;
      const path = hiddenWorktree;
      hiddenWorktree = undefined;
      this.#setWorktreeCreating(path, false);
    };
    try {
      if (child.resumeFile) {
        await this.#resumeChild(child);
        return;
      }
      const role = child.role!;
      let setup: WorktreeSetup | undefined;
      if (!child.cwd) {
        const cwd = await childWorktree(
          conversation.cwd,
          child.worktree,
          child.title,
          child.repository?.mainPath,
          (plan) => {
            this.#setWorktreeCreating(plan.path, true);
            hiddenWorktree = plan.path;
            child.pendingWorktree = plan;
            this.#saveChild(child);
          },
        );
        // Removal may have started while this child was queued or resolving its path.
        this.#checkWorktreeAvailable(cwd);
        child.cwd = cwd;
        if (child.pendingWorktree) {
          child.createdWorktree = child.cwd;
          child.createdBranch = child.pendingWorktree.branch;
          delete child.pendingWorktree;
          this.#saveChild(child);
          revealWorktree();
          await this.store.workspaceIndex?.refresh(
            child.repository?.mainPath ?? conversation.cwd,
          );
          setup = await worktreeSetup(child.cwd, this.store);
        } else {
          const previousCreated = [...this.#children.values()].find(
            (previous) =>
              !previous.worktreeRemoved &&
              previous.task === child.task &&
              previous.createdWorktree === child.cwd,
          );
          child.createdWorktree = previousCreated?.createdWorktree;
          child.createdBranch = previousCreated?.createdBranch;
        }
      }
      if (this.#closed || child.state !== "waiting") {
        this.#saveChild(child);
        return;
      }
      try {
        child.branch =
          (
            await collectGit(
              child.cwd,
              ["symbolic-ref", "--quiet", "--short", "HEAD"],
              undefined,
              [0, 1],
            )
          ).stdout
            .toString("utf8")
            .trim() || undefined;
        const base = await collectGit(child.cwd, ["rev-parse", "HEAD"]);
        child.baseCommit ??=
          [...this.#children.values()].find(
            (other) =>
              !other.worktreeRemoved &&
              other.cwd === child.cwd &&
              other.baseCommit &&
              (other.task === child.task ||
                this.terminals.isCliRunning(other.terminalId ?? "")),
          )?.baseCommit ?? base.stdout.toString("utf8").trim();
      } catch {
        /* Non-Git folders have no change measurement. */
      }
      const previous = this.#children.get(child.handoffFrom ?? "");
      const pending = [...(child.pendingMessageFiles ?? [])];
      const request = await assignmentText(
        this.store,
        child,
        previous,
        pending,
      );
      const instructions = (directory: string) =>
        childTeamText(role, {
          directory,
          windows: process.platform === "win32",
        });

      child.instructionFile = await this.#file(
        child.id,
        `instructions-${randomUUID()}.md`,
        "",
      );
      const requestFile = `delegation-${randomUUID()}.md`;
      if (this.#closed || child.state !== "waiting") {
        this.#saveChild(child);
        return;
      }
      const options = await this.#options(
        { conversation: child.conversation, child: child.id },
        child.candidate!,
        child.instructionFile,
        instructions,
        async (directory) =>
          `Open the file ${await copyDeliveryFile(requestFile, directory, request)} with your file-reading tool (it is a normal file, not an iori command) and follow the delegated request.`,
      );
      if (this.#closed || child.state !== "waiting") {
        this.#dispose(child.id);
        return;
      }
      if (child.assignmentEventId) {
        options.initialDeliveryIds = ["assignment:" + child.assignmentEventId];
        child.assignmentFiles = pending;
        this.#storeChild(child);
      }
      this.#creatingTerminals.add(child);
      const response = await this.terminals.createTerminal(
        {
          clientPublicKey: `team:${child.conversation}`,
          operationId: randomUUID(),
        },
        child.cwd,
        undefined,
        child.candidate!.cli,
        options,
        setup,
      );
      if (!response.ok)
        throw new Error(
          "Could not start child CLI. Check the CLI and team settings.",
        );
      child.terminalId = response.result.terminal.id;
      if (this.#closed || child.state !== "waiting") {
        await this.terminals.stopTeamTerminal(child.terminalId);
        this.#dispose(child.id);
        this.#saveChild(child);
        return;
      }
      const preparation = this.terminals.summary(child.terminalId)?.setup;
      if (preparation?.state === "failed")
        throw new Error(
          preparation.exitCode === undefined
            ? "Setup command was interrupted"
            : `Setup command failed (exit ${preparation.exitCode})`,
        );
      // Freeze the startup queue before switching the child to live sends.
      const late = (child.pendingMessageFiles ?? []).filter(
        (file) => !pending.includes(file),
      );
      const startedAt = Date.now();
      Object.assign(child, childAfterStart(child, startedAt));
      child.parentResponse = "pending";
      if (!this.terminals.summary(child.terminalId)?.cliStatus) {
        this.#checkBaselines.set(child.id, startedAt);
        this.#scheduleCheckIn();
      }
      const revision = task.revisions.find((r) => r.child === child.id);
      if (revision) {
        revision.candidate = child.candidate;
        this.store.putTeamTask(task);
      }
      this.#saveChild(child);
      const states = this.#pendingCliStates.take(child.terminalId);
      if (states.length) {
        // Queue replay before any later observation can use the child ID key.
        await this.#run(async () => {
          for (const state of states) await this.#applyCliState(child, state);
        }, child.id);
      }
      for (const file of late) await this.#deliverMessage(child, file);
    } catch (error) {
      if (child.pendingWorktree) {
        await this.#recoverChildWorktree(child, true);
        this.#saveChild(child);
      }
      if (child.state !== "waiting") return;
      child.state = "failed";
      child.failure =
        error instanceof Error ? error.message : "Child startup failed.";
      delete child.capacityReasons;
      this.#dispose(child.id);
      this.#cancelUnresumable(child);
      this.#saveChild(child);
      revealWorktree();
      await this.#notice(child, "failed");
    } finally {
      revealWorktree();
      if (
        this.#creatingTerminals.delete(child) &&
        !this.#creatingTerminals.size
      )
        this.#pendingCliStates.clear();
    }
  }
  #elapsed(child: TeamChild): void {
    if (child.startedAt !== undefined) {
      if (!child.elapsedUnavailable)
        child.elapsedMs = (child.elapsedMs ?? 0) + Date.now() - child.startedAt;
      child.endedAt = Date.now();
      delete child.startedAt;
    }
  }
  #pendingNotice(child: TeamChild, deliveryId?: string): void {
    child.parentNoticePending = true;
    if (deliveryId) {
      child.parentNoticeDeliveryId = deliveryId;
      delete child.parentNoticeNeedsResume;
    } else {
      delete child.parentNoticeDeliveryId;
      child.parentNoticeNeedsResume = true;
    }
    this.#saveChild(child);
  }
  #clearParentNotice(child: TeamChild): void {
    delete child.parentNoticePending;
    delete child.parentNoticeDeliveryId;
    delete child.parentNoticeNeedsResume;
    this.store.transaction(() => {
      this.store.updateParentNoticePending(child.id, false);
      this.#storeChild(child);
    });
    this.#eventsChanged(child.task, child.conversation);
    this.#publishChild(child);
  }
  #noticeDelivered(targets: TeamChild[], id: string): void {
    // A previous delivery can finish after a newer report or question.
    for (const child of targets)
      if (child.parentNoticeDeliveryId === id) this.#clearParentNotice(child);
  }
  async #notice(
    child: TeamChild,
    event: Parameters<typeof teamNotice>[2],
  ): Promise<void> {
    await this.#sendParentNotice(
      child.conversation,
      teamNotice(
        child.role?.name ?? child.roleName,
        child.title,
        event,
        child.failure,
        child.cliError ? child.task : undefined,
      ),
      (
        {
          reported: "report",
          "asked a question": "question",
          failed: "failed",
          "is idle without a report or question": "no_report",
        } as const
      )[event],
      [child],
      `parent-notice:${child.id}:${randomUUID()}`,
    );
  }
  async #sendParentNotice(
    conversationId: string,
    text: string,
    kind: TerminalPendingNotificationKind,
    targets: TeamChild[] = [],
    deliveryId = `parent-notice:${conversationId}:${randomUUID()}`,
  ): Promise<void> {
    const notices = this.#handoffs.get(conversationId);
    if (notices) {
      notices.push(
        () =>
          void this.#sendParentNotice(
            conversationId,
            text,
            kind,
            targets,
            deliveryId,
          ),
      );
      return;
    }
    const conversation = this.#conversations.get(conversationId);
    const running =
      conversation && this.terminals.isCliRunning(conversation.terminalId);
    for (const child of targets)
      this.#pendingNotice(child, running ? deliveryId : undefined);
    if (!running) return;
    const revision = this.#planRevisions.get(conversationId) ?? 0;
    const previous = this.#lastNotice.get(conversationId);
    const plan = conversation.plan;
    const now = Date.now();
    const reminder =
      previous !== undefined && previous.revision === revision
        ? teamPlanReminder(
            plan?.goal || plan?.tasks.length ? plan?.updatedAt : undefined,
            now,
          )
        : "";
    this.#lastNotice.set(conversationId, { at: now, revision });
    await this.terminals
      .sendLine(
        conversation.terminalId,
        text + reminder,
        () => this.#noticeDelivered(targets, deliveryId),
        deliveryId,
        {
          kind,
          createdAt: now,
          ...(targets.length === 1
            ? {
                roleName: targets[0]!.role?.name ?? targets[0]!.roleName,
                title: targets[0]!.title,
              }
            : {}),
        },
      )
      .catch(() => {});
  }
  async #replacement(
    child: TeamChild,
    command?: Extract<TeamCommand, { kind: "send" }>,
  ) {
    const task = this.#tasks.get(child.task)!;
    const worktree =
      child.cwd === this.#conversation(child.conversation).cwd
        ? "parent"
        : child.cwd
          ? await this.#worktreeName(child.cwd)
          : child.worktree;
    const next = await this.#enqueue(
      task,
      child.title,
      child.roleId,
      worktree,
      child.repository,
      command,
      child,
    );
    this.conditionsChanged();
    return next;
  }
  async #send(
    child: TeamChild,
    command: Extract<TeamCommand, { kind: "send" }>,
  ): Promise<CommandResult> {
    const task = this.#tasks.get(child.task)!;
    const { type, body, attachments, replyTo } = command;
    await this.#measureChild(child);
    if (
      type !== "answer" &&
      child.role?.reuse === false &&
      child.state !== "waiting"
    ) {
      const { child: next, eventId } = await this.#replacement(child, command);
      return ok(
        `New child ${next.id}; same task ${task.id}. Message ${eventId}.`,
        {
          child: next.id,
          task: task.id,
          eventId,
        },
      );
    }
    const resume = needsResume(
      child.state,
      this.terminals.isCliRunning(child.terminalId ?? ""),
    );
    if (
      resume &&
      (!child.candidate || !child.instructionFile || !child.terminalId)
    )
      throw new Error(
        "No child session to resume. Delegate a continuation using its task ID.",
      );
    const questions =
      type === "answer" ? this.store.openQuestions(child.task, child.id) : [];
    if (!replyTo && questions.length > 1)
      throw new Error(
        `Multiple unanswered questions: ${questions.join(", ")}. Specify --reply-to ID.`,
      );
    if (replyTo && !questions.includes(replyTo))
      throw new Error("Unknown or answered question.");
    let file = "";
    let queued = false;
    const eventId = await this.#record(
      child,
      {
        kind: type,
        files: messageFiles(body, attachments),
        deliveryStatus: "pending",
        recipientChildId: child.id,
        replyToEventId: replyTo ?? questions.at(-1),
      },
      (path) => {
        file = path;
        queued = child.state === "waiting";
        (child.messageFiles ??= []).push(file);
        (child.pendingMessageFiles ??= []).push(file);
        if (type === "answer") child.latestAnswerFile = file;
        if (type === "revise") {
          task.revisions.push({
            child: child.id,
            candidate: child.candidate,
            at: Date.now(),
            file,
          });
          this.store.putTeamTask(task);
        }
        if (resume) {
          child.resumeFile = file;
          child.state = "waiting";
          delete child.waiting;
          delete child.capacityReasons;
        }
        this.#storeChild(child);
      },
    );
    if (child.parentNoticePending) this.#clearParentNotice(child);
    this.#publishChild(child);
    const sent = (text: string) =>
      ok(`${text} Message ${eventId}.`, { eventId });
    if (resume) {
      this.conditionsChanged();
      await this.#allocation;
      const state = this.#replyState(child);
      return ok(
        `Message queued for resume; child ${child.id}; ${state}${child.waiting ? ` (${child.waiting})` : ""}. Message ${eventId}.`,
        {
          eventId,
          child: child.id,
          state,
          ...(child.waiting ? { waiting: child.waiting } : {}),
        },
      );
    }
    if (queued)
      return sent(
        this.#startups.has(child)
          ? "Message queued while the child starts; it will be delivered after the CLI starts."
          : child.resumeFile
            ? "Message queued for resume; not delivered yet."
            : "Message added to the queued request; not delivered yet.",
      );
    const delivery = await this.#deliverMessage(child, file, type);
    child.state = "running";
    delete child.stoppedBy;
    delete child.failure;
    delete child.cliError;
    this.#saveChild(child);
    return sent(
      delivery === "delivered"
        ? "Message delivered to the child's CLI screen."
        : "Message queued while the child CLI waits for approval or input; not delivered yet. Check iori tasks.",
    );
  }
  async #copyMessage(child: TeamChild, file: string, directory: string) {
    const ref = this.store.messageReference(child.task, file);
    if (!ref) throw new Error("Message unavailable.");
    const message = await deliveryMessage(this.store, child.task, ref.eventId);
    return copyDeliveryFile(file, directory, message.text);
  }
  async #deliverMessage(
    child: TeamChild,
    file: string,
    type: "message" | "answer" | "request" | "revise" = "message",
    prefix = "",
  ): Promise<"queued" | "delivered"> {
    const recorded = this.store.messageReference(child.task, file)?.kind;
    const kind =
      recorded === "answer" || recorded === "revise" ? recorded : "request";
    const directory = this.#deliveryDirectories.get(child.id)!;
    const deliveredFile = await this.#copyMessage(child, file, directory);
    if (this.#deliveryDirectories.get(child.id) !== directory) return "queued";
    const receipt = this.#deliveryIds(child, [file])[0]!;
    return this.terminals.sendLine(
      child.terminalId!,
      `${prefix}[iori] Parent ${type}: Open the file ${deliveredFile} with your file-reading tool (it is a normal file, not an iori command) and follow the message.`,
      () => {
        if (this.#deliveryDirectories.get(child.id) === directory)
          this.#delivered(child, file);
      },
      receipt,
      { kind, createdAt: Date.now() },
    );
  }
  // A restarted CLI gets new receipts. A late acknowledgement from its
  // previous route must not consume a requeued message.
  #deliveryIds(child: TeamChild, files: string[]) {
    const ids = files.map(
      (file) => ((child.pendingDeliveryIds ??= {})[file] = randomUUID()),
    );
    this.#storeChild(child);
    return ids;
  }
  #assignmentDelivered(child: TeamChild) {
    const id = child.assignmentEventId;
    if (!id) return;
    this.store.transaction(() => {
      this.store.updateEventDelivery(id, "delivered");
      delete child.assignmentEventId;
      for (const file of child.assignmentFiles ?? [])
        this.#updateDelivery(child, file);
      delete child.assignmentFiles;
      this.#storeChild(child);
    });
    this.#eventsChanged(child.task, child.conversation);
    this.#publishChild(child);
  }
  #delivered(child: TeamChild, file: string) {
    if (!child.pendingMessageFiles?.includes(file)) return;
    this.store.transaction(() => {
      this.#updateDelivery(child, file);
      child.parentResponse = "pending";
      this.#storeChild(child);
    });
    this.#eventsChanged(child.task, child.conversation);
    this.#publishChild(child);
  }
  #updateDelivery(child: TeamChild, file: string) {
    const event = this.store.messageReference(child.task, file);
    if (event) this.store.updateEventDelivery(event.eventId, "delivered");
    child.pendingMessageFiles = child.pendingMessageFiles?.filter(
      (pending) => pending !== file,
    );
    if (child.pendingDeliveryIds) delete child.pendingDeliveryIds[file];
    if (!child.pendingMessageFiles?.length) {
      delete child.pendingMessageFiles;
      delete child.pendingDeliveryIds;
    }
  }

  async #resumeChild(child: TeamChild): Promise<void> {
    const instructions = child.role
      ? (directory: string) =>
          childTeamText(child.role!, {
            directory,
            windows: process.platform === "win32",
          })
      : await readFile(child.instructionFile!, "utf8");
    if (this.#closed || child.state !== "waiting") return;
    const pending = [...(child.pendingMessageFiles ?? [])];
    const inputAsArgument = await this.terminals.canResumeWithInput(
      child.terminalId!,
    );
    const historyLocation =
      "[iori] The original request and previous parent messages are now available at iori read --list --instructions. Use iori read --message ID to read earlier messages.";
    const initial = async (directory: string) => {
      if (!inputAsArgument) return "";
      const files = await Promise.all(
        pending.map((file) => this.#copyMessage(child, file, directory)),
      );
      return `${historyLocation} Parent message: Open the files ${files.join(" and ")} with your file-reading tool (these are normal files, not iori commands) and follow the messages in order.`;
    };
    const options = await this.#options(
      { conversation: child.conversation, child: child.id },
      child.candidate!,
      child.instructionFile!,
      instructions,
      initial,
    );
    if (inputAsArgument)
      options.initialDeliveryIds = this.#deliveryIds(child, pending);
    if (inputAsArgument)
      options.initialDelivered = () => {
        if (
          this.#deliveryDirectories.get(child.id) !==
          options.team.teamFilesDirectory
        )
          return;
        for (const file of pending) this.#delivered(child, file);
      };
    child.parentResponse = "pending";
    const resumed = await this.terminals.restartTeamTerminal(
      child.terminalId!,
      options,
    );
    delete child.resumeFile;
    if (this.#closed || child.state !== "waiting") {
      if (resumed) await this.terminals.stopTeamTerminal(child.terminalId!);
      this.#dispose(child.id);
      this.#saveChild(child);
      return;
    }
    if (!resumed) {
      this.#dispose(child.id);
      child.state = "stopped";
      this.#saveChild(child);
      await this.#run(async () => {
        if (
          child.state === "stopped" &&
          this.#tasks.get(child.task)?.currentChild === child.id
        )
          await this.#replacement(child);
      }, child.id);
      return;
    }
    Object.assign(child, childAfterStart(child, Date.now()));
    delete child.failure;
    delete child.cliError;
    this.#saveChild(child);
    let prefix = inputAsArgument ? "" : historyLocation + " ";
    for (const file of [...(child.pendingMessageFiles ?? [])]) {
      if (inputAsArgument && pending.includes(file)) continue;
      await this.#deliverMessage(child, file, "message", prefix);
      prefix = "";
    }
  }
  async #worktreeName(cwd: string): Promise<string> {
    const result = await collectGit(cwd, ["branch", "--show-current"]);
    return result.stdout.toString("utf8").trim();
  }
  async close(): Promise<void> {
    clearInterval(this.#storageTimer);
    await this.#cleaning;
    this.store.onStorageDeleted(undefined);
    await this.terminals.pauseTeamEvents();
    this.#closed = true;
    this.#clearCheckTimer();
    await Promise.all(this.#serials.values());
    await this.#allocation;
    await Promise.all(this.#startups.values());
    for (const child of this.#children.values()) {
      this.#saveChild(child);
      if (
        !this.terminals.preservesTerminals &&
        ["running", "reported", "question"].includes(child.state)
      ) {
        this.#elapsed(child);
        child.state = "stopped";
        child.stoppedBy = "host_restart";
        this.#saveChild(child);
      }
    }
  }
}
