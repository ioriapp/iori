import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { constants, watch, type FSWatcher } from "node:fs";
import {
  type FileHandle,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  opendir,
  open,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import terminalNative from "@iori/terminal-native";
import { commandCredentials } from "./command-auth.ts";
import { CommandDirectories } from "./command-directory.ts";

export type Caller = { conversation: string; child?: string };
export type CommandResult = { ok: boolean; text: string; data?: unknown };
export function commandFailure(error: unknown): CommandResult {
  return {
    ok: false,
    text: error instanceof Error ? error.message : "iori command failed.",
  };
}
async function commandBase(base?: string): Promise<string> {
  if (!base) return tmpdir();
  try {
    await mkdir(base, { recursive: true, mode: 0o700 });
    const info = await lstat(base);
    if (info.isSymbolicLink() || !info.isDirectory()) return tmpdir();
    if (process.platform === "win32") {
      // The ACL helper checks ownership before restricting an existing base.
      terminalNative.restrictToCurrentUser(base, true);
    } else if (info.uid !== process.getuid!() || (info.mode & 0o022) !== 0) {
      return tmpdir();
    }
    return base;
  } catch {
    // An untrusted or inaccessible CLI temp base must not stop the team.
    return tmpdir();
  }
}
export type UploadedAttachmentRef = {
  transferId: string;
  name: string;
  title?: string;
  tempPath: string;
  byteLength: number;
};

/** Only the daemon constructs this object. The mailbox accepts arrays for argv. */
export type ReceivedCommand = {
  argv: unknown[];
  jsonRequested?: boolean;
  attachments?: UploadedAttachmentRef[];
};

type UploadChunk = {
  sendId: string;
  index: number;
  sequence: number;
  data: string;
  final: boolean;
  name?: string;
  title?: string;
};
type PendingUpload = {
  completed: UploadedAttachmentRef[];
  current?: {
    file: FileHandle;
    path: string;
    sequence: number;
    byteLength: number;
  };
  writing: boolean;
  lastActivity: number;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
async function initializeUploads(root: string): Promise<string> {
  const directory = join(root, "team-command-uploads");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error("Invalid attachment directory.");
  if (process.platform === "win32")
    terminalNative.restrictToCurrentUser(directory, true);
  else await chmod(directory, 0o700);
  // Only a cold daemon starts a receiver. A Host reconnect keeps live uploads.
  for await (const entry of await opendir(directory)) {
    if (entry.isDirectory() && uuid.test(entry.name))
      // An open Windows file can still be in use. Retry at next cold start.
      await rm(join(directory, entry.name), {
        recursive: true,
        force: true,
      }).catch(() => {});
  }
  return directory;
}

const uploadIdleMs = 10 * 60_000;

async function discardUpload(upload: PendingUpload) {
  if (upload.current) {
    await upload.current.file.close().catch(() => {});
    await rm(upload.current.path, { force: true }).catch(() => {});
  }
  for (const file of upload.completed)
    await rm(file.tempPath, { force: true }).catch(() => {});
}

class SessionUploads {
  readonly #directory: string;
  readonly #pending = new Map<string, PendingUpload>();
  #ready?: Promise<void>;

  constructor(root: string, session: string) {
    this.#directory = join(root, session);
  }

  async abort(sendId: string) {
    const upload = this.#pending.get(sendId);
    if (!upload) return;
    this.#pending.delete(sendId);
    // A concurrent writer owns its handle until the write settles.
    if (!upload.writing) await discardUpload(upload);
  }

  async receive(chunk: UploadChunk): Promise<CommandResult> {
    const { sendId, index, sequence, data, name, title } = chunk;
    // Other commands can upload concurrently in this same CLI session.
    // Reclaim abandoned batches only after a full idle interval.
    const cutoff = Date.now() - uploadIdleMs;
    for (const [id, pending] of this.#pending)
      if (id !== sendId && !pending.writing && pending.lastActivity <= cutoff)
        await this.abort(id);
    const invalid = new Error("Invalid attachment upload.");
    if (
      typeof sendId !== "string" ||
      !uuid.test(sendId) ||
      typeof data !== "string" ||
      typeof chunk.final !== "boolean" ||
      (chunk.final &&
        (typeof name !== "string" ||
          !name ||
          name === "." ||
          name === ".." ||
          name.includes("\0") ||
          name.includes("/") ||
          (process.platform === "win32" && /[\\:]/u.test(name)) ||
          (title !== undefined &&
            (typeof title !== "string" ||
              !title.trim() ||
              title.includes("\0")))))
    )
      throw invalid;
    const bytes = Buffer.from(data, "base64");
    if (bytes.toString("base64") !== data) throw invalid;
    const upload: PendingUpload = this.#pending.get(sendId) ?? {
      completed: [],
      writing: false,
      lastActivity: Date.now(),
    };
    if (
      upload.writing ||
      index !== upload.completed.length ||
      sequence !== (upload.current?.sequence ?? 0)
    )
      throw invalid;
    this.#pending.set(sendId, upload);
    upload.writing = true;
    try {
      if (!upload.current) {
        await (this.#ready ??= mkdir(this.#directory, { mode: 0o700 }).catch(
          (error) => {
            this.#ready = undefined;
            throw error;
          },
        ));
        const path = join(this.#directory, randomUUID());
        upload.current = {
          file: await open(path, "wx", 0o600),
          path,
          sequence: 0,
          byteLength: 0,
        };
      }
      const current = upload.current;
      await current.file.writeFile(bytes);
      current.byteLength += bytes.length;
      current.sequence++;
      if (!chunk.final) return { ok: true, text: "" };
      await current.file.close();
      const transferId = randomUUID();
      upload.completed.push({
        transferId,
        name: name!,
        ...(title !== undefined ? { title } : {}),
        tempPath: current.path,
        byteLength: current.byteLength,
      });
      upload.current = undefined;
      return { ok: true, text: "", data: { transferId } };
    } catch {
      // Never expose daemon-private paths in filesystem errors.
      throw new Error("Attachment upload failed.");
    } finally {
      upload.writing = false;
      upload.lastActivity = Date.now();
      if (this.#pending.get(sendId) !== upload) await discardUpload(upload);
    }
  }

  take(sendId: unknown, references: unknown): UploadedAttachmentRef[] {
    if (typeof sendId !== "string")
      throw new Error("Invalid attachment reference.");
    const upload = this.#pending.get(sendId);
    if (
      !upload ||
      upload.writing ||
      upload.current ||
      !Array.isArray(references) ||
      !references.length ||
      references.length !== upload.completed.length ||
      upload.completed.some(({ transferId, name, title }, i) => {
        const ref = references[i];
        return (
          ref?.transferId !== transferId ||
          ref.name !== name ||
          ref.title !== title ||
          Object.keys(ref).some(
            (key) => !["transferId", "name", "title"].includes(key),
          )
        );
      })
    )
      throw new Error("Invalid attachment reference.");
    this.#pending.delete(sendId);
    return upload.completed;
  }

  async close() {
    for (const upload of this.#pending.values())
      await upload.current?.file.close().catch(() => {});
    this.#pending.clear();
    if (this.#ready)
      await rm(this.#directory, { recursive: true, force: true });
  }
}

interface CommandRoute<C> {
  session: string;
  secret: Buffer;
  caller: C;
  uploads?: SessionUploads;
  directory: string;
  watcher: FSWatcher;
  pending: Set<Promise<void>>;
  reading: Set<string>;
  scan?: Promise<void>;
  retired: boolean;
  changed: boolean;
}
/** A per-session mailbox in the CLI's writable temp area. Credentials never
 * enter argv, stored team records, terminal input/output, or error messages. */
export class CommandReceiver<C = Caller> {
  readonly #routes = new Map<string, CommandRoute<C>>();
  readonly #cleanup = new Set<Promise<void>>();
  #commands?: CommandDirectories;
  #uploadRoot?: string;
  readonly execute: (
    caller: C,
    argv: unknown,
    commandSessionId: string,
  ) => Promise<CommandResult>;
  constructor(execute: CommandReceiver<C>["execute"]) {
    this.execute = execute;
  }
  async listen(root: string): Promise<void> {
    this.#commands = new CommandDirectories(root);
    await this.#commands.initialize();
    // Failure to secure staging must not disable unrelated Terminal sessions.
    this.#uploadRoot = await initializeUploads(root).catch(() => undefined);
  }
  /** Prepare paths for CLI arguments and instructions without authorizing setup. */
  async prepare(base?: string) {
    const directory = await mkdtemp(
      join(await commandBase(base), "iori-team-"),
    );
    if (process.platform === "win32")
      terminalNative.restrictToCurrentUser(directory);
    else await chmod(directory, 0o700);
    await this.#commands!.create(directory);
    const bin =
      process.platform === "win32"
        ? directory
        : dirname(fileURLToPath(import.meta.resolve("@iori/terminal-native")));
    const path = process.env.PATH ?? process.env.Path ?? "";
    const env: Record<string, string> = {
      IORI_COMMAND_BIN: bin,
      PATH: bin + delimiter + path,
      IORI_COMMAND_DIRECTORY: directory,
      IORI_TEAM_FILES_DIRECTORY: this.#commands!.deliveryDirectory(directory),
    };
    return { env, dispose: () => this.#commands!.remove(directory) };
  }
  async register(
    caller: C,
    base?: string,
    prepared?: Awaited<ReturnType<CommandReceiver<C>["prepare"]>>,
  ) {
    const { env } = prepared ?? (await this.prepare(base));
    const directory = env.IORI_COMMAND_DIRECTORY!;
    const session = randomUUID();
    const secret = randomBytes(32);
    const route: CommandRoute<C> = {
      caller,
      uploads: this.#uploadRoot
        ? new SessionUploads(this.#uploadRoot, session)
        : undefined,
      session,
      secret,
      directory,
      watcher: watch(directory, () => void this.#scan(route)),
      pending: new Set(),
      reading: new Set(),
      retired: false,
      changed: false,
    };
    route.watcher.on("error", () => {});
    this.#routes.set(session, route);
    const authorized: Record<string, string> = {
      ...env,
      IORI_COMMAND_SESSION: session,
      IORI_COMMAND_AUTH: secret.toString("hex"),
    };
    return {
      session,
      env: authorized,
      dispose: () => {
        this.#routes.delete(session);
        secret.fill(0);
        this.#retire(route);
      },
    };
  }
  hasSession(session: string) {
    return this.#routes.has(session);
  }
  #scan(route: CommandRoute<C>): Promise<void> {
    route.changed = true;
    if (route.scan) return route.scan;
    const scan = this.#scanDirectory(route);
    route.scan = scan;
    void scan.finally(() => {
      route.scan = undefined;
    });
    return scan;
  }
  async #scanDirectory(route: CommandRoute<C>): Promise<void> {
    try {
      do {
        route.changed = false;
        const directory = await opendir(route.directory);
        for await (const entry of directory) {
          if (route.retired) break;
          const file = entry.name;
          if (
            !/^[a-f0-9-]{36}\.request\.json$/u.test(file) ||
            route.reading.has(file)
          )
            continue;
          route.reading.add(file);
          // Authenticate one file at a time: file count and body size cannot
          // create an unbounded set of simultaneous reads or retained bodies.
          let authenticated = false;
          try {
            authenticated = await this.#authenticate(route, file);
          } catch {
            // A removed/retired request does not stop the remaining mailbox.
          }
          if (authenticated && !route.retired) {
            const pending = this.#respond(route, file);
            route.pending.add(pending);
            void pending.finally(() => {
              route.pending.delete(pending);
            });
          } else route.reading.delete(file);
        }
      } while (route.changed && !route.retired);
    } catch {
      // Session retirement removes the directory while a scan may be active.
    }
  }
  async #authenticate(route: CommandRoute<C>, name: string): Promise<boolean> {
    const request = join(route.directory, name);
    const info = await lstat(request);
    if (!info.isFile() || info.isSymbolicLink()) return false;
    const file = await open(request, constants.O_RDONLY | constants.O_NONBLOCK);
    let authenticated = false;
    try {
      if ((await file.stat()).isFile()) {
        const credentials = await commandCredentials(file);
        authenticated = this.#authenticatedRoute(credentials) === route;
      }
    } finally {
      await file.close();
    }
    if (!authenticated) {
      try {
        await this.#writeResponse(request, {
          ok: false,
          text: "Unauthorized iori call.",
        });
      } finally {
        await rm(request);
      }
    }
    return authenticated;
  }
  async #writeResponse(request: string, result: CommandResult): Promise<void> {
    const response = request.replace(/\.request\.json$/u, ".response.json");
    await writeFile(response + ".tmp", JSON.stringify(result), {
      flag: "wx",
      mode: 0o600,
    });
    await rename(response + ".tmp", response);
  }
  async #respond(route: CommandRoute<C>, file: string): Promise<void> {
    const request = join(route.directory, file);
    try {
      const info = await lstat(request);
      if (!info.isFile() || info.isSymbolicLink()) return;
      const input = await readFile(request, "utf8");
      const result = await this.#handle(route, input);
      await this.#writeResponse(request, result);
    } catch {
      // Never dump the request envelope or overwrite a pre-existing temp file.
    } finally {
      // Absence of both request and response signals publish failure to iori.
      // If removal fails, keep it marked as reading so it cannot execute again.
      await rm(request, { force: true }).then(
        () => route.reading.delete(file),
        () => {},
      );
    }
  }
  async #handle(route: CommandRoute<C>, input: string): Promise<CommandResult> {
    let envelope: {
      session?: unknown;
      auth?: unknown;
      argv?: unknown;
      json?: unknown;
      upload?: UploadChunk;
      abortUpload?: unknown;
      sendId?: unknown;
      attachments?: unknown;
    };
    try {
      envelope = JSON.parse(input);
    } catch {
      return { ok: false, text: "Unauthorized iori call." };
    }
    if (this.#authenticatedRoute(envelope) !== route)
      return { ok: false, text: "Unauthorized iori call." };
    try {
      const { argv, json, upload, sendId, attachments, abortUpload } = envelope;
      const hasAttachments = attachments !== undefined || sendId !== undefined;
      if (upload !== undefined || hasAttachments || abortUpload !== undefined) {
        if (
          !route.caller ||
          typeof route.caller !== "object" ||
          !("conversation" in route.caller)
        )
          throw new Error("Attachments require an iori team.");
        if (!route.uploads) throw new Error("Attachment storage unavailable.");
        if (abortUpload !== undefined) {
          if (
            typeof abortUpload !== "string" ||
            upload !== undefined ||
            hasAttachments ||
            argv !== undefined
          )
            throw new Error("Invalid attachment upload.");
          await route.uploads.abort(abortUpload);
          return { ok: true, text: "" };
        }
        if (upload !== undefined) {
          if (!upload || argv !== undefined || hasAttachments)
            throw new Error("Invalid attachment upload.");
          return await route.uploads.receive(upload);
        }
      }
      // Never forward a caller-supplied object as a resolved daemon command.
      if (
        !Array.isArray(argv) ||
        (json !== undefined && typeof json !== "boolean")
      )
        throw new Error("Invalid command arguments.");
      const command: ReceivedCommand = { argv };
      if (argv[0] === "read" && json !== undefined)
        command.jsonRequested = json;
      if (hasAttachments) {
        if (!["delegate", "send", "ask", "report"].includes(argv[0]))
          throw new Error("Unexpected attachments.");
        command.attachments = route.uploads!.take(sendId, attachments);
      }
      try {
        return await this.execute(
          route.caller,
          command.attachments || command.jsonRequested !== undefined
            ? command
            : argv,
          route.session,
        );
      } finally {
        // The handler has finished copying (or rejected) this single-use batch.
        // Retirement retries cleanup if an open file could not yet be removed.
        for (const file of command.attachments ?? [])
          await rm(file.tempPath, { force: true }).catch(() => {});
      }
    } catch (error) {
      if (typeof envelope.upload?.sendId === "string")
        await route.uploads?.abort(envelope.upload.sendId);
      return commandFailure(error);
    }
  }
  #authenticatedRoute(envelope: {
    session?: unknown;
    auth?: unknown;
  }): CommandRoute<C> | undefined {
    if (
      !envelope ||
      typeof envelope.session !== "string" ||
      typeof envelope.auth !== "string" ||
      !/^[a-f0-9]{64}$/u.test(envelope.auth)
    )
      return undefined;
    const route = this.#routes.get(envelope.session);
    if (
      !route ||
      !timingSafeEqual(route.secret, Buffer.from(envelope.auth, "hex"))
    )
      return undefined;
    return route;
  }
  #retire(route: CommandRoute<C>): void {
    route.retired = true;
    route.watcher.close();
    const cleanup = (async () => {
      await route.scan;
      await Promise.all(route.pending);
      await Promise.all([
        route.uploads?.close(),
        this.#commands!.remove(route.directory),
      ]);
    })();
    this.#cleanup.add(cleanup);
    void cleanup.catch(() => {}).finally(() => this.#cleanup.delete(cleanup));
  }
  async close(): Promise<void> {
    for (const route of this.#routes.values()) {
      route.secret.fill(0);
      this.#retire(route);
    }
    this.#routes.clear();
    await Promise.all(this.#cleanup);
  }
}
