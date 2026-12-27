import type { ReactNode } from "react";
import {
  FieldRow,
  SettingsSection as Section,
} from "../components/page-layout.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import type { Translate } from "../settings/shared.tsx";
import { EditorListState } from "./EditorListState.tsx";
import { availableEditorsForMode } from "./selection.ts";
import { useExternalEditorStore } from "./store.ts";

export function ExternalEditorGeneralSettings({
  defaultEditorId,
  onDefaultEditorChange,
  preferenceError,
  t,
}: {
  defaultEditorId?: string;
  onDefaultEditorChange: (editorId: string | undefined) => void;
  preferenceError: (field: string) => ReactNode;
  t: Translate;
}) {
  const { enabled, editors, editorsStatus } = useExternalEditorStore();
  if (!enabled) return null;
  const choices = availableEditorsForMode(editors, "local");
  const missing =
    defaultEditorId && !choices.some(({ id }) => id === defaultEditorId);
  const automatic =
    choices.length === 1
      ? t("Automatic ({editor})").replace("{editor}", choices[0].name)
      : t("Automatic (ask every time)");
  const label = t("Default editor");
  return (
    <Section
      title={t("External editor")}
      id="external-editor"
      className="[&>.section-body]:min-h-14"
      tabIndex={-1}
    >
      <EditorListState
        status={editorsStatus}
        empty={!choices.length}
        emptyLayout="settings"
        t={t}
      >
        <FieldRow label={label} error={preferenceError("externalEditor")}>
          <Select
            value={defaultEditorId ?? "automatic"}
            onValueChange={(value) =>
              onDefaultEditorChange(value === "automatic" ? undefined : value)
            }
          >
            <SelectTrigger
              aria-label={label}
              className="max-w-full min-w-0 whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:min-w-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              align="end"
              className="max-w-[min(28rem,var(--radix-select-content-available-width))]"
            >
              <SelectItem value="automatic">{automatic}</SelectItem>
              {missing && (
                <SelectItem value={defaultEditorId} disabled>
                  {t("{editor} was not found.").replace("{editor}", label)}
                </SelectItem>
              )}
              {choices.map((editor) => (
                <SelectItem
                  key={editor.id}
                  value={editor.id}
                  textValue={editor.name}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {editor.name}
                    {editor.showPath && (
                      <span className="block font-mono text-xs text-muted-foreground">
                        {editor.path}
                      </span>
                    )}
                  </span>
                  {editor.supportsRemoteSsh && (
                    <Badge variant="neutral">{t("SSH")}</Badge>
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
      </EditorListState>
    </Section>
  );
}
