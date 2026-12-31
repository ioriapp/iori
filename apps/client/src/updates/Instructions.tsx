import { useState } from "react";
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
import { CopyValue } from "../settings/web-setup/Fields.tsx";
import type { Translate } from "../settings/shared.tsx";
const compose = `services:
  web:
    image: ghcr.io/ioriapp/iori-web:latest
    container_name: iori-webui
    restart: unless-stopped
    ports:
      - "127.0.0.1:8787:8787"
    volumes:
      - web-data:/data
volumes:
  web-data: {}`;
export function Instructions({
  setup = false,
  binary = false,
  t,
  close,
  trigger,
}: {
  setup?: boolean;
  binary?: boolean;
  t: Translate;
  close: () => void;
  trigger: HTMLButtonElement;
}) {
  const title = t(setup ? "Manual installation" : "Update instructions");
  const [value, setValue] = useState(binary ? "binary" : "docker");
  const body = (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <Tabs value={value} onValueChange={setValue}>
          <TabsList variant="line" aria-label={title}>
            <TabsTrigger value="docker">Docker Compose</TabsTrigger>
            <TabsTrigger value="binary">{t("Standalone binary")}</TabsTrigger>
          </TabsList>
          <TabsContent value="docker" className="grid gap-3">
            {setup && (
              <>
                <p>
                  {t(
                    "Save this as compose.yaml. Replace the URL with your WebUI URL.",
                  )}
                </p>
                <div>
                  <CopyValue t={t} value={compose} label="Copy" />
                </div>
              </>
            )}
            {!setup && (
              <p>
                {t(
                  "Run these commands in the folder containing compose.yaml. If you pinned the image tag, change it first.",
                )}
              </p>
            )}
            <CopyValue
              t={t}
              label="Copy"
              value={
                setup
                  ? "docker compose run --rm web config set --public-url https://my-pc.example.ts.net --listen 0.0.0.0:8787 && docker compose up -d"
                  : "docker compose pull web &&\ndocker compose up -d --no-deps web"
              }
            />
          </TabsContent>
          <TabsContent value="binary" className="grid gap-3">
            <p>
              {t(
                setup
                  ? "Run in the extracted folder with your WebUI URL."
                  : "Stop iori-web, replace the executable, then run ./iori-web serve with the same data directory.",
              )}
            </p>
            <CopyValue
              t={t}
              label="Copy"
              value={
                setup
                  ? "./iori-web config set --public-url https://my-pc.example.ts.net --listen 127.0.0.1:8787 && ./iori-web serve"
                  : "./iori-web serve"
              }
            />
          </TabsContent>
          {setup && (
            <>
              <p>
                {t(
                  "After startup, open another terminal and create a browser invitation. See the self-hosted WebUI guide for details.",
                )}
              </p>
              <CopyValue
                t={t}
                label="Copy command"
                value={
                  value === "docker"
                    ? "docker exec iori-webui iori-web invite"
                    : "./iori-web invite"
                }
              />
            </>
          )}
        </Tabs>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          {t("Close")}
        </Button>
      </DialogFooter>
    </>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="sm:max-w-140 [&_code]:whitespace-pre-wrap"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
      >
        {body}
      </DialogContent>
    </Dialog>
  );
}
