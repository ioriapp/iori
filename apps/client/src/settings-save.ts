import type { SettingsSection } from "./settings/shared.tsx";
import { useLayoutEffect, useRef } from "react";

/** Read whether a section has changes that have not been explicitly saved. */
export type SettingsEditor = {
  (): boolean;
  chapter?: SettingsSection;
  reconnect?: "relay" | "address";
  label?: string;
  anchor?: string;
  discard?: () => void;
  save?: () => Promise<boolean>;
};
export type RegisterSettingsEditor = (editor: SettingsEditor) => () => void;

export function useSettingsEditor(
  isDirty: SettingsEditor,
  register?: RegisterSettingsEditor,
  discard?: () => void,
  save?: () => Promise<boolean>,
) {
  const latest = useRef(isDirty);
  latest.current = isDirty;
  const reset = useRef(discard);
  reset.current = discard;
  const commit = useRef(save);
  commit.current = save;
  const hasSave = Boolean(save);
  useLayoutEffect(() => {
    const editor: SettingsEditor = () => latest.current();
    editor.discard = () => reset.current?.();
    if (hasSave) {
      editor.save = () => commit.current?.() ?? Promise.resolve(true);
    }
    return register?.(editor);
  }, [register, hasSave]);
}

// A Relay change still needs a live connection. Editing the address reconnects.
export function dirtySettings(editors: Set<SettingsEditor>) {
  const order = (editor: SettingsEditor) =>
    editor.reconnect === "address" ? 2 : editor.reconnect === "relay" ? 1 : 0;
  return [...editors]
    .filter((editor) => editor())
    .sort((a, b) => order(a) - order(b));
}

export function settingsField(
  register: RegisterSettingsEditor | undefined,
  label: string,
  anchor?: string,
  reconnect?: SettingsEditor["reconnect"],
): RegisterSettingsEditor | undefined {
  return (
    register &&
    ((editor) => register(Object.assign(editor, { label, anchor, reconnect })))
  );
}
