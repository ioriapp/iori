import "../index.css";
import { UpdateProgress } from "./UpdateProgress.tsx";
import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Bell, Check, Monitor, Settings } from "lucide-react";
import { isMobileViewport } from "../hooks/mobile-viewport.ts";
import { translator } from "../i18n.ts";
import { AsyncState } from "../components/AsyncState.tsx";
import {
  NavList,
  NavListItem,
  NavListSection,
} from "../components/NavList.tsx";
import {
  FieldRow,
  LoadRecovery,
  PageBody,
  PageHeader,
  SectionSave,
  SettingsChapter,
  SettingsSection,
} from "../components/page-layout.tsx";
import { StatusIndicator } from "../components/StatusIndicator.tsx";
import { UnsavedChangesDialog } from "../components/UnsavedChangesDialog.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";
import { NativeSelect } from "../components/ui/native-fields.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/ui/tabs.tsx";
import { Textarea } from "../components/ui/textarea.tsx";

const t = translator("ja");
const variants = [
  "default",
  "outline",
  "secondary",
  "ghost",
  "destructive",
  "link",
] as const;
const sizes = ["xs", "default", "icon-xs", "icon"] as const;
const rows = [
  { label: "General", icon: Settings },
  { label: "Display", icon: Monitor },
  { label: "Notifications", icon: Bell },
  { label: "Connection", description: "Host" },
];

function Controls() {
  const [name, setName] = useState("iori");
  const [saved, setSaved] = useState("");
  const save = () => setSaved(name);
  return (
    <SettingsSection title="SettingsSection" onSave={save}>
      <FieldRow label="Input" stacked>
        <Input
          aria-label="Input"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </FieldRow>
      <FieldRow label="Select">
        <Select defaultValue="PC">
          <SelectTrigger aria-label="Select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PC">PC</SelectItem>
            <SelectItem value="mobile">モバイル</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>
      <FieldRow label="NativeSelect">
        <NativeSelect aria-label="NativeSelect">
          <option value="PC">PC</option>
          <option value="mobile">モバイル</option>
        </NativeSelect>
      </FieldRow>
      <FieldRow label="Textarea" stacked>
        <Textarea aria-label="Textarea" />
      </FieldRow>
      <FieldRow label="Switch">
        <Switch aria-label="Switch" defaultChecked />
      </FieldRow>
      <FieldRow label="Checkbox">
        <Checkbox aria-label="Checkbox" />
      </FieldRow>
      <SectionSave
        t={t}
        dirty={saved !== name}
        onSave={save}
        message={saved === name ? t("Saved") : undefined}
      />
    </SettingsSection>
  );
}

const modes = ["ready", "loading", "empty", "error"] as const;

function Feedback() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const [failed, setFailed] = useState(true);
  return (
    <SettingsSection title="AsyncState">
      <Tabs defaultValue="ready">
        <TabsList variant="line">
          {modes.map((mode) => (
            <TabsTrigger key={mode} value={mode}>
              {mode}
            </TabsTrigger>
          ))}
        </TabsList>
        {modes.map((mode) => (
          <TabsContent key={mode} value={mode}>
            <AsyncState
              mode={mode}
              emptyTitle="empty"
              errorTitle={t("Failed")}
              t={t}
            >
              <div className="flex flex-wrap items-center gap-3">
                StatusIndicator
                {(
                  ["running", "waiting", "idle", "failed", "done"] as const
                ).map((status) => (
                  <StatusIndicator key={status} status={status} t={t} />
                ))}
              </div>
            </AsyncState>
            {mode === "empty" && (
              <SettingsSection title={t("Forgejo and Gitea")}>
                <AsyncState
                  align="start"
                  mode="empty"
                  emptyTitle={t("No sites yet.")}
                  errorTitle={t("Failed")}
                  t={t}
                >
                  {null}
                </AsyncState>
              </SettingsSection>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <div>
        {failed ? (
          <LoadRecovery
            message={t("Failed")}
            retryLabel={t("Retry")}
            onRetry={() => setFailed(false)}
          />
        ) : (
          <Button variant="outline" onClick={() => setFailed(true)}>
            LoadRecovery
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Dialog</DialogTitle>
              <DialogDescription>DialogDescription</DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
        <Button variant="outline" onClick={() => setOpen(true)}>
          UnsavedChangesDialog
        </Button>
        <UnsavedChangesDialog
          open={open}
          onCancel={close}
          onSave={close}
          onDiscard={close}
          t={t}
        />
      </div>
    </SettingsSection>
  );
}

function Catalog() {
  const [dark, setDark] = useState(false);
  const [mobile, setMobile] = useState(() =>
    isMobileViewport({
      width: innerWidth,
      height: innerHeight,
      allowShortScreen: true,
    }),
  );
  const [active, setActive] = useState("General");
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.ioriMobile = String(mobile);
    root.classList.toggle("dark", dark);
  }, [mobile, dark]);
  return (
    <div className="mx-auto max-w-full mobile:w-97.5">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <strong className="mr-auto">iori UI</strong>
        <Button variant="outline" onClick={() => setDark(!dark)}>
          {dark ? "ライト" : "ダーク"}
        </Button>
        <Button variant="outline" onClick={() => setMobile(!mobile)}>
          {mobile ? "PC" : "モバイル"}
        </Button>
      </div>
      <div className="flex mobile:flex-col">
        <NavList aria-label="NavList">
          <NavListSection title="NavListItem">
            {rows.map((row) => (
              <NavListItem
                key={row.label}
                active={active === row.label}
                label={t(row.label)}
                description={row.description}
                icon={row.icon}
                onClick={() => setActive(row.label)}
                trailing={
                  row.label === "Display" ? (
                    <StatusIndicator
                      status="waiting"
                      label={t("Unsaved changes")}
                    />
                  ) : row.label === "Notifications" ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      3
                    </span>
                  ) : undefined
                }
              />
            ))}
          </NavListSection>
        </NavList>
        <main className="min-w-0 flex-1 px-8 py-6 mobile:px-4">
          <PageBody>
            <PageHeader title={t(active)} description="PageHeader" />
            <div>
              <SettingsChapter aria-label="Button">
                <SettingsSection title="Button">
                  <div className="flex flex-wrap items-center gap-2">
                    {variants.map((variant) => (
                      <Button key={variant} variant={variant}>
                        {variant}
                      </Button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {sizes.map((size) =>
                      size.startsWith("icon") ? (
                        <Button
                          key={size}
                          variant="outline"
                          aria-label={size}
                          title={size}
                          size={size}
                        >
                          <Check />
                        </Button>
                      ) : (
                        <Button key={size} size={size}>
                          {size}
                        </Button>
                      ),
                    )}
                  </div>
                </SettingsSection>
              </SettingsChapter>
              <SettingsChapter aria-label="Badge">
                <SettingsSection title="Badge">
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ...variants,
                        "running",
                        "waiting",
                        "failed",
                        "neutral",
                      ] as const
                    ).map((variant) => (
                      <Badge key={variant} variant={variant}>
                        {variant}
                      </Badge>
                    ))}
                  </div>
                </SettingsSection>
              </SettingsChapter>
              <SettingsChapter aria-label="FieldRow" title="FieldRow">
                <Controls />
              </SettingsChapter>
              <SettingsChapter aria-label="StatusIndicator">
                <Feedback />
              </SettingsChapter>
              <SettingsChapter aria-label={t("Progress")}>
                <SettingsSection title={t("Progress")}>
                  <UpdateProgress t={t} />
                </SettingsSection>
              </SettingsChapter>
            </div>
          </PageBody>
        </main>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Catalog />);
