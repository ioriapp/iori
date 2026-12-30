import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
// The shared tokens and Dockview base styles load before component styles.
import "./index.css";
import App from "./App";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { useWebViewport } from "./hooks/use-web-viewport.ts";
import { FileTransferDialogs } from "./files/FileUploads.tsx";
import { PopoutHistoryApp } from "./teams/history/PopoutHistoryApp.tsx";
import { PopoutFilesApp } from "./PopoutFilesApp.tsx";
import { native } from "./native.ts";
import { readWebInvitation } from "./web-session.ts";
import { WebRegistrationGate } from "./WebRegistrationGate.tsx";
import { WebFilesTabApp } from "./WebFilesTabApp.tsx";
import { readFilesTabId } from "./web-files-tab.ts";

const initialCode = native.isProductWeb ? readWebInvitation() : "";
const filesTabId = native.isProductWeb
  ? readFilesTabId(location.hash)
  : undefined;

// Let component menus handle the event first; suppress only the WebView menu.
document.addEventListener("contextmenu", (event) => {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const target = event.target;
  if (
    target.closest("input, textarea, [data-iori-part='terminal-viewport']") ||
    target.closest<HTMLElement>("[contenteditable]")?.isContentEditable ||
    window.getSelection()?.toString()
  )
    return;
  event.preventDefault();
});

// Keep external file drops from navigating the WebView even with no Files View.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (event) => {
    if ((event as DragEvent).dataTransfer?.types.includes("Files"))
      event.preventDefault();
  });
}

// A Files View moved out of the workspace opens in a window of its own.
const popout = new URLSearchParams(window.location.search).get("popout");

const client = (
  <>
    <App />
    <FileTransferDialogs />
  </>
);

function ClientViewport({ children }: { children: ReactNode }) {
  const isMobile = useIsMobile();
  useWebViewport(isMobile);
  return children;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {!native.isProductWeb && popout === "files" ? (
      <PopoutFilesApp />
    ) : (
      <ClientViewport>
        {!native.isWebRuntime && popout === "task-history" ? (
          <PopoutHistoryApp />
        ) : native.isProductWeb ? (
          <WebRegistrationGate initialCode={initialCode}>
            {filesTabId === undefined ? (
              client
            ) : (
              <WebFilesTabApp id={filesTabId} />
            )}
          </WebRegistrationGate>
        ) : (
          client
        )}
      </ClientViewport>
    )}
  </StrictMode>,
);
