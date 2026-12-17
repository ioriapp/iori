import { native } from "../native.ts";

export async function copyErrorKey(error: unknown): Promise<string> {
  if (native.isWebRuntime) {
    if (!window.isSecureContext)
      return "Connect over HTTPS to use the clipboard.";
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      // A background tab or missing user gesture can also trigger NotAllowedError.
      try {
        const permission = await navigator.permissions?.query({
          name: "clipboard-write" as PermissionName,
        });
        if (permission?.state === "denied")
          return "Allow clipboard access in your browser settings.";
      } catch {
        // Some browsers do not expose clipboard permissions.
      }
    }
  }
  return "Could not copy.";
}
