import { P } from "../components/flow/Notice.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogContent,
  DialogHeader,
} from "../components/ui/dialog.tsx";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "../components/ui/tabs.tsx";
import { CopyValue, WebUiGuide } from "../settings/web-setup/Fields.tsx";
import type { Translate } from "../settings/shared.tsx";

export function Instructions({
  language,
  binary = false,
  t,
  close,
  trigger,
}: {
  language: string;
  binary?: boolean;
  t: Translate;
  close: () => void;
  trigger: HTMLButtonElement;
}) {
  const title = t("Update instructions");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        frame="work-compact"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Tabs defaultValue={binary ? "binary" : "docker"}>
            <TabsList variant="line" aria-label={title}>
              <TabsTrigger value="docker">Docker Compose</TabsTrigger>
              <TabsTrigger value="binary">{t("Standalone binary")}</TabsTrigger>
            </TabsList>
            <TabsContent value="docker" className="grid gap-3">
              <p>
                {t(
                  "Run these commands in the folder containing compose.yaml. If you pinned the image tag, change it first.",
                )}
              </p>
              <CopyValue
                t={t}
                label="Copy"
                value={
                  "docker compose pull web &&\ndocker compose up -d --no-deps web"
                }
              />
            </TabsContent>
            <TabsContent value="binary" className="grid gap-3">
              <P names={["./iori-web serve"]}>
                {t(
                  "Stop iori-web, replace the executable, then run ./iori-web serve with the same data directory.",
                )}
              </P>
              <CopyValue t={t} label="Copy" value="./iori-web serve" />
            </TabsContent>
          </Tabs>
        </DialogBody>
        <DialogFooter>
          <WebUiGuide language={language} section="update" t={t} />
          <Button variant="outline" onClick={close}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
