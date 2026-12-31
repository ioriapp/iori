import { useEffect, useRef, useState } from "react";
import {
  finishWebEdits,
  hasWebEdits,
  reloadWebPage,
  webUpdates,
  webSessionProblem,
} from "../web-session.ts";
import { Button } from "../components/ui/button.tsx";
import { UnsavedChangesDialog } from "../components/UnsavedChangesDialog.tsx";
import { notices } from "../notices.ts";
import { cancelBatch, resumeBatch, useBatch, webProgress } from "./batch.ts";
import type { Translate } from "../settings/shared.tsx";

export function WebRestart({
  t,
  outdated,
  version,
}: {
  t: Translate;
  outdated: boolean;
  version: string;
}) {
  const { webTarget, reload, beforeUpdate } = useBatch();
  const [confirm, setConfirm] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const openedFromBanner = useRef(false);
  const restoreBannerFocus = useRef(false);
  const ready = !!reload || outdated;
  useEffect(() => {
    if (!beforeUpdate && !confirm && restoreBannerFocus.current) {
      restoreBannerFocus.current = false;
      reloadButtonRef.current?.focus({ preventScroll: true });
    }
  }, [beforeUpdate, confirm]);
  useEffect(() => {
    try {
      const expected = sessionStorage.getItem("iori.webUpdate");
      sessionStorage.removeItem("iori.webUpdate");
      if (expected === version)
        notices.show({
          key: "web-update",
          text: t("WebUI updated to {version}.").replace("{version}", version),
        });
    } catch {
      // Storage is optional.
    }
  }, [version, t]);
  useEffect(() => {
    setStalled(false);
    if (!webTarget || ready) return;
    let active = true;
    let timer: number;
    let stalledTimer: number | undefined;
    async function poll() {
      try {
        const status = await webUpdates.status();
        if (!active) return;
        window.clearTimeout(stalledTimer);
        stalledTimer = undefined;
        setStalled(false);
        webProgress(status);
      } catch {
        if (active && stalledTimer === undefined)
          stalledTimer = window.setTimeout(() => setStalled(true), 15000);
      }
      if (active && !webSessionProblem()) timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearTimeout(stalledTimer);
    };
  }, [webTarget, ready]);
  useEffect(() => {
    if (!reload && !(outdated && webTarget)) return;
    if (!hasWebEdits()) reloadWebPage(reload ?? webTarget);
    else setConfirm(true);
  }, [outdated, webTarget, reload]);

  async function finish(discard: boolean) {
    if (!beforeUpdate && discard) return reloadWebPage(reload ?? webTarget);
    setSaving(true);
    const done = await finishWebEdits(discard);
    setSaving(false);
    setError(!done);
    if (!done) return;
    if (beforeUpdate) resumeBatch();
    else reloadWebPage(reload ?? webTarget);
  }
  if (beforeUpdate || confirm) {
    const blocked = !beforeUpdate && (outdated || error);
    return (
      <UnsavedChangesDialog
        open
        t={t}
        title={blocked ? t("Reload page?") : undefined}
        saving={saving}
        canSave={!blocked}
        discardLabel={blocked ? t("Reload without saving") : undefined}
        description={t(
          blocked
            ? "Reloading will discard unsaved edits. Copy any changes you need to keep."
            : beforeUpdate
              ? "Save your edits in Files before updating the WebUI?"
              : "Save your edits in Files before reloading?",
        )}
        error={error ? t("Could not save.") : undefined}
        onCancel={() => {
          if (beforeUpdate) cancelBatch();
          if (openedFromBanner.current && (ready || stalled))
            restoreBannerFocus.current = true;
          openedFromBanner.current = false;
          setConfirm(false);
          setError(false);
        }}
        onDiscard={() => void finish(true)}
        onSave={() => void finish(false)}
      />
    );
  }
  if (!ready && !stalled) return null;
  return (
    <div
      role="alert"
      className="pointer-events-auto fixed inset-x-0 bottom-0 z-(--z-toast) flex flex-wrap items-center justify-center gap-3 border-t border-status-waiting bg-card p-3 text-sm"
    >
      {t(
        !ready
          ? "Restart is taking longer than expected. Reload the page or check the server status."
          : "This page and iori-web use different versions. Copy any unsaved drafts before reloading.",
      )}
      <Button
        ref={reloadButtonRef}
        onClick={() => {
          if (!hasWebEdits()) return reloadWebPage(reload ?? webTarget);
          openedFromBanner.current = true;
          setConfirm(true);
        }}
      >
        {t(ready ? "Reload page" : "Reload now")}
      </Button>
    </div>
  );
}
