import { createHash, randomUUID } from "node:crypto";
import { lstatSync, unlinkSync, type Stats } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  ProtocolValidationError,
  type TeamParamsByMethod,
  type TeamRetentionDays,
  type TeamStorageInfo,
  type TeamStorageDeletePreview,
  type TeamStorageDeleteResult,
  type TeamStorageRetentionResult,
} from "@iori/protocol";
import type { Connection } from "../store/connection.ts";
import { checkDirectory, checkedFile, missing } from "./events-store.ts";

type Filter = TeamParamsByMethod["teams.storage.delete"];
type Setting = TeamParamsByMethod["teams.storage.retention.set"];
type Guard = (conversationId: string, fileId: string) => boolean;
type Ref = {
  file_id: string;
  storage_rel_path: string;
  content_status: string;
  role: string;
  task_id: string;
  conversation_id: string;
  kind: string;
  is_legacy_revision: number;
  closed: number | null;
  grace: number | null;
  busy: number | null;
  excluded: number;
};
type Item = { key: string; bytes: number; refs: Ref[]; identity: string };
type Policy = { cutoffAt?: number; includeLegacy: boolean };
type Job = {
  storage_rel_path: string;
  job_id: string;
  reason: string;
  started_at: number;
  cutoff_at: number;
  include_legacy: number;
  identity: string;
};
const DAY = 86_400_000;

export function retentionStart(closed: number | null, grace: number | null) {
  if (closed === null || !Number.isFinite(closed)) return;
  return grace === null ? closed : Math.max(closed, grace);
}

function category(refs: Ref[], policy: Policy, guard: Guard) {
  if (!refs.length || refs.some((r) => r.excluded)) return "excluded";
  for (const r of refs) {
    const start = retentionStart(r.closed, r.grace);
    if (start === undefined || r.busy || guard(r.conversation_id, r.file_id))
      return "protected";
    if (policy.cutoffAt === undefined || !(start <= policy.cutoffAt))
      return "recent";
  }
  if (!policy.includeLegacy && refs.some((r) => r.is_legacy_revision))
    return "legacy";
  return "eligible";
}

function counts(items: Item[]) {
  const tasks = new Set<string>();
  let messages = 0,
    attachments = 0,
    bytes = 0;
  for (const item of items) {
    for (const r of item.refs) tasks.add(r.task_id);
    if (item.refs.some((r) => r.role === "attachment")) attachments++;
    else messages++;
    bytes += item.bytes;
  }
  return { tasks: tasks.size, messages, attachments, bytes };
}

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function identity(stat: Stats, refs: Ref[]) {
  return fingerprint([
    stat.dev,
    stat.ino,
    stat.size,
    stat.mtimeMs,
    stat.ctimeMs,
    refs.map((r) => r.file_id),
  ]);
}

// Count paths not owned by the journal, including parent instructions, without
// following links or treating unknown files as deletion candidates.
async function inventory(root: string) {
  const files = new Map<string, Stats>();
  const seen = new Set<string>();
  async function visit(path: string, prefix: string) {
    checkDirectory(path);
    for (const name of await readdir(path)) {
      const child = join(path, name);
      const stat = lstatSync(child, { throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.isDirectory()) await visit(child, prefix + name + "/");
      else if (stat.isFile()) {
        const id = stat.dev + "/" + stat.ino;
        if (seen.has(id)) continue;
        seen.add(id);
        files.set(prefix + name, stat);
      }
    }
  }
  if (lstatSync(root, { throwIfNoEntry: false })) await visit(root, "");
  return files;
}

const references = `SELECT f.file_id, f.storage_rel_path, f.content_status, f.role,
 e.task_id,e.conversation_id,e.kind,e.is_legacy_revision,
 json_extract(p.value_json,'$.closedAt') AS closed,
 json_extract(p.value_json,'$.migrationGraceStartAt') AS grace,
 (e.kind IN ('decision','input') OR EXISTS (
    SELECT 1 FROM team_conversations owner WHERE owner.id=substr(f.storage_rel_path,1,instr(f.storage_rel_path,'/')-1)
 )) AS excluded,
 (c.id IS NULL OR t.id IS NULL OR p.id IS NULL OR
  json_extract(c.value_json,'$.task') IS NOT e.task_id OR
  json_extract(c.value_json,'$.conversation') IS NOT e.conversation_id OR
  json_extract(t.value_json,'$.conversation') IS NOT e.conversation_id OR
  json_extract(c.value_json,'$.state') IN ('waiting','running','question') OR
  json_extract(c.value_json,'$.resumeFile') IS NOT NULL OR
  json_array_length(c.value_json,'$.pendingMessageFiles')>0 OR
  json_extract(c.value_json,'$.parentNoticePending')=1 OR
  parent.id IS NOT NULL OR child.id IS NOT NULL OR
  e.delivery_status IN ('pending','unknown') OR e.parent_notice_pending=1) AS busy
 FROM team_event_files f JOIN team_task_events e ON e.event_id=f.event_id
 LEFT JOIN team_children c ON c.id=e.child_id
 LEFT JOIN team_tasks t ON t.id=e.task_id
 LEFT JOIN team_conversations p ON p.id=e.conversation_id
 LEFT JOIN terminals parent ON parent.id=json_extract(p.value_json,'$.terminalId')
 LEFT JOIN terminals child ON child.id=json_extract(c.value_json,'$.terminalId')
 WHERE f.storage_rel_path IS NOT NULL AND f.content_status IN ('available','deleting')`;

export function createStorageCleanup(
  { database, transaction }: Connection,
  root: string,
  readers: Map<string, number>,
) {
  let notifyDeleted: ((taskIds: Set<string>) => void) | undefined;
  let isProtected: Guard = () => false;
  const allRefs = database.prepare(references + " ORDER BY f.file_id");
  const current = database.prepare(
    references + " AND f.storage_rel_path=? ORDER BY f.file_id",
  );
  const settings = () =>
    database.prepare("SELECT retention_days FROM team_storage_settings").get()!
      .retention_days as TeamRetentionDays;
  function classify(refs: Ref[], policy: Policy) {
    if (refs.length && readers.has(refs[0]!.storage_rel_path))
      return "protected";
    return category(refs, policy, isProtected);
  }
  function snapshot(
    physical: Map<string, Stats>,
    filter: Filter,
    now: number,
    proposed?: TeamRetentionDays,
  ) {
    const retentionDays = settings();
    const days =
      proposed === undefined
        ? (filter.olderThanDays ?? retentionDays)
        : proposed;
    const policy: Policy = {
      cutoffAt: days === null ? undefined : now - days * DAY,
      includeLegacy: !!filter.includeLegacyRevisions,
    };
    const grouped = Map.groupBy(
      allRefs.all() as Ref[],
      (r) => r.storage_rel_path,
    );
    const items: Item[] = [],
      legacy: Item[] = [];
    let totalBytes = 0,
      protectedBytes = 0,
      excludedBytes = 0,
      excludedFiles = 0;
    // Never schedule a managed path whose ownership cannot be verified.
    // Keep its size in the inventory but exclude it from cleanup.
    for (const key of grouped.keys()) {
      try {
        checkedFile(root, key);
      } catch {
        grouped.delete(key);
      }
    }
    for (const [key, stat] of physical) {
      const refs = grouped.get(key) ?? [];
      const bytes = stat.size;
      totalBytes += bytes;
      const type = classify(refs, policy);
      if (type === "excluded") {
        excludedBytes += bytes;
        excludedFiles++;
        continue;
      }
      const item = { key, refs, bytes, identity: identity(stat, refs) };
      if (type === "eligible") items.push(item);
      else if (type === "legacy") legacy.push(item);
      else protectedBytes += bytes;
    }
    const affected = counts(items),
      protectedLegacy = counts(legacy);
    const generation = fingerprint([
      retentionDays,
      days,
      policy.includeLegacy,
      items.map((i) => i.identity).sort(),
    ]);
    const info: TeamStorageInfo = {
      location: root,
      totalBytes,
      totalFiles: physical.size,
      protectedBytes,
      excludedBytes,
      excludedFiles,
      retentionDays,
      generation,
      reclaimableBytes: affected.bytes,
      reclaimableTasks: affected.tasks,
      reclaimableMessages: affected.messages,
      reclaimableAttachments: affected.attachments,
      legacyRevisionsBytes: protectedLegacy.bytes,
      legacyRevisionsMessages: protectedLegacy.messages,
      legacyRevisionsTasks: protectedLegacy.tasks,
    };
    const preview: TeamStorageDeletePreview = {
      generation,
      cutoffAt: policy.cutoffAt,
      affectedBytes: affected.bytes,
      affectedMessages: affected.messages,
      affectedAttachments: affected.attachments,
      affectedTasks: affected.tasks,
      legacyRevisionsProtectedBytes: protectedLegacy.bytes,
    };
    return { items, policy, info, preview };
  }
  async function getStorageInfo(now = Date.now()) {
    return snapshot(await inventory(root), {}, now).info;
  }

  const finish = database.prepare(
    "DELETE FROM team_storage_jobs WHERE storage_rel_path=?",
  );
  function restore(key: string) {
    database
      .prepare(
        `UPDATE team_event_files SET content_status='available' WHERE storage_rel_path=? AND content_status='deleting'`,
      )
      .run(key);
    finish.run(key);
  }
  function complete(job: Job, now: number) {
    database
      .prepare(
        `UPDATE team_event_files SET content_status='deleted',deleted_at=?,deleted_reason=?,preview=''
     WHERE storage_rel_path=? AND content_status='deleting'`,
      )
      .run(now, job.reason, job.storage_rel_path);
    finish.run(job.storage_rel_path);
  }

  function processJob(
    job: Job,
    now: number,
    changed: Set<string>,
  ): Item | undefined {
    const key = job.storage_rel_path;
    const policy = {
      cutoffAt: job.cutoff_at,
      includeLegacy: !!job.include_legacy,
    };
    // The intent must be durable before unlink. A missing file is evidence of
    // an interrupted unlink only if the transition to deleting was committed.
    transaction(() => {
      const refs = current.all(key) as Ref[];
      try {
        checkedFile(root, key);
      } catch (error) {
        if (!missing(error)) throw error;
        if (refs.some((r) => r.content_status === "deleting")) {
          complete(job, now);
          for (const ref of refs) changed.add(ref.task_id);
        } else finish.run(key);
        return;
      }
      database
        .prepare(
          "UPDATE team_event_files SET content_status='deleting' WHERE storage_rel_path=? AND content_status='available'",
        )
        .run(key);
    });
    return transaction(() => {
      if (
        !database
          .prepare(
            "SELECT 1 FROM team_storage_jobs WHERE job_id=? AND storage_rel_path=?",
          )
          .get(job.job_id, key)
      )
        return;
      const refs = current.all(key) as Ref[];
      if (classify(refs, policy) !== "eligible") {
        restore(key);
        return;
      }
      const { stat, path } = checkedFile(root, key);
      if (identity(stat, refs) !== job.identity) {
        restore(key);
        return;
      }
      unlinkSync(path);
      complete(job, now);
      return { key, refs, identity: job.identity, bytes: stat.size };
    });
  }
  async function run(
    jobs: Job[],
    now: number,
  ): Promise<TeamStorageDeleteResult> {
    const deleted: Item[] = [],
      failedItems: string[] = [];
    let skippedCount = 0;
    const changed = new Set<string>();
    try {
      for (const [index, job] of jobs.entries()) {
        if (index && index % 50 === 0) await setImmediate();
        try {
          const item = processJob(job, now, changed);
          if (item) {
            deleted.push(item);
            for (const ref of item.refs) changed.add(ref.task_id);
          } else skippedCount++;
        } catch (error) {
          if (error instanceof ProtocolValidationError) {
            transaction(() => restore(job.storage_rel_path));
            skippedCount++;
            continue;
          }
          const key = job.storage_rel_path;
          const ref = current.get(key);
          if (ref) failedItems.push(String(ref.file_id));
          // Preserve the job if unlink succeeded but SQLite failed, so recovery
          // can finish the tombstone without deleting a replacement file.
          try {
            checkedFile(root, key);
            transaction(() => restore(key));
          } catch (recoveryError) {
            if (!missing(recoveryError)) throw recoveryError;
          }
        }
      }
    } finally {
      if (changed.size) notifyDeleted?.(changed);
    }
    const totals = counts(deleted);
    return {
      deletedBytes: totals.bytes,
      deletedTasks: totals.tasks,
      deletedAttachments: totals.attachments,
      deletedMessages: totals.messages,
      failedCount: failedItems.length,
      skippedCount,
      failedItems: failedItems.length ? failedItems : undefined,
      generation: (await getStorageInfo(now)).generation,
    };
  }
  let queue = Promise.resolve<unknown>(undefined);
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const runTask = queue.then(work, work);
    queue = runTask.then(
      () => undefined,
      () => undefined,
    );
    return runTask;
  }
  async function schedule(
    filter: Filter,
    now: number,
    reason: "manual" | "automatic",
    setting?: Setting,
  ) {
    return serialize(async () => {
      const physical = await inventory(root);
      const jobs = transaction(() => {
        const { info, items, policy, preview } = snapshot(
          physical,
          filter,
          now,
          setting?.retentionDays,
        );
        const currentRetention = info.retentionDays;
        // Only writes need the confirmation supplied by the requesting client.
        // When extending retention or disabling auto-deletion without immediate
        // deletion, clients may confirm either the target preview generation or
        // the current storage info generation. Shortening always requires the
        // target preview generation.
        const confirmed = filter.expectedGeneration;
        if (confirmed !== undefined && confirmed !== preview.generation) {
          const nonShortening =
            setting &&
            !setting.applyImmediately &&
            (setting.retentionDays === null ||
              (currentRetention !== null &&
                setting.retentionDays > currentRetention));
          const currentGeneration = nonShortening
            ? snapshot(physical, {}, now).info.generation
            : undefined;
          if (confirmed !== currentGeneration)
            throw new ProtocolValidationError(
              "file_conflict",
              "Team storage changed",
            );
        }
        if (setting) {
          database
            .prepare("UPDATE team_storage_settings SET retention_days=?")
            .run(setting.retentionDays);
          if (!setting.applyImmediately) return [];
        }
        const jobId = randomUUID();
        return items.map((item) => {
          const job: Job = {
            storage_rel_path: item.key,
            job_id: jobId,
            started_at: now,
            reason,
            cutoff_at: policy.cutoffAt!,
            include_legacy: Number(policy.includeLegacy),
            identity: item.identity,
          };
          database
            .prepare("INSERT INTO team_storage_jobs VALUES (?,?,?,?,?,?,?)")
            .run(
              item.key,
              jobId,
              now,
              reason,
              job.cutoff_at,
              job.include_legacy,
              item.identity,
            );
          return job;
        });
      });
      return run(jobs, now);
    });
  }
  return {
    onStorageDeleted(notify: typeof notifyDeleted) {
      notifyDeleted = notify;
    },
    setStorageProtection(guard: Guard) {
      isProtected = guard;
    },
    getStorageInfo,
    async previewStorageDelete(filter: Filter = {}, now = Date.now()) {
      return snapshot(await inventory(root), filter, now).preview;
    },
    async previewStorageRetention(
      { retentionDays }: Setting,
      now = Date.now(),
    ) {
      return snapshot(await inventory(root), {}, now, retentionDays).preview;
    },
    async setStorageRetention(
      setting: Setting,
      now = Date.now(),
    ): Promise<TeamStorageRetentionResult> {
      const result = await schedule(
        { expectedGeneration: setting.expectedGeneration },
        now,
        "automatic",
        setting,
      );
      return {
        retentionDays: setting.retentionDays,
        generation: result.generation,
        deleteResult: setting.applyImmediately ? result : undefined,
      };
    },
    deleteStorage(filter: Filter = {}, now = Date.now()) {
      return schedule(filter, now, "manual");
    },
    cleanupStorage(now = Date.now()) {
      return schedule({}, now, "automatic");
    },
    resumeStorageJobs(now = Date.now()) {
      return serialize(async () => {
        const jobs = database
          .prepare("SELECT * FROM team_storage_jobs")
          .all() as Job[];
        return run(jobs, now);
      });
    },
  };
}
