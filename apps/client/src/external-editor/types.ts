export type ExternalEditorId =
  | "vscode"
  | "vscode-insiders"
  | "vscodium"
  | "cursor"
  | "zed"
  | "sublime"
  | "intellij-idea"
  | "webstorm"
  | "pycharm"
  | "goland"
  | "rustrover"
  | "clion"
  | "rider"
  | "phpstorm"
  | "rubymine";

export type ExternalEditor = {
  id: string;
  kind: ExternalEditorId;
  name: string;
  path: string;
  supportsRemoteSsh: boolean;
  sshExtensionName?: string;
};

export type ExternalEditorOpenRequest = {
  editorId: string;
  hostKey: string;
  mode: "local" | "ssh";
  targetKind: "file" | "folder";
  path: string;
  line?: number;
  column?: number;
  remoteOs?: string;
};

export type ExternalEditorTarget = Omit<
  ExternalEditorOpenRequest,
  "editorId"
> & {
  hostLabel: string;
  unsavedInFiles?: boolean;
  /** Whether changes are still unsaved after the current save finishes. */
  waitForPendingSave?: () => Promise<boolean>;
};

export const sshEditorNames = [
  "VS Code",
  "VS Code Insiders",
  "VSCodium",
  "Cursor",
  "Zed",
];
export const localEditorNames = [
  ...sshEditorNames,
  "Sublime Text",
  "IntelliJ IDEA",
  "WebStorm",
  "PyCharm",
  "GoLand",
  "RustRover",
  "CLion",
  "Rider",
  "PhpStorm",
  "RubyMine",
];

const errorCodes = [
  "unsupported_window",
  "unsupported",
  "editor_not_found",
  "editor_ssh_unsupported",
  "not_same_machine",
  "host_not_registered",
  "ssh_destination_missing",
  "invalid_ssh_destination",
  "ssh_password_not_allowed",
  "invalid_path",
  "target_not_found",
  "permission_denied",
  "launch_failed",
] as const;

export function parseExternalEditorError(cause: unknown) {
  let error = cause instanceof Error ? cause.message : cause;
  if (typeof error === "string") {
    try {
      error = JSON.parse(error);
    } catch {
      return undefined;
    }
  }
  if (!error || typeof error !== "object" || !("code" in error))
    return undefined;
  const code = errorCodes.find((value) => value === error.code);
  if (code)
    return {
      code,
      message:
        "message" in error && typeof error.message === "string"
          ? error.message
          : "",
    };
}
