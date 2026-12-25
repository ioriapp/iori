import { readFile } from "node:fs/promises";
import { request } from "node:http";

export async function readNotifyEndpoint(
  notifyFile = process.env.IORI_CLI_NOTIFY_FILE,
) {
  try {
    const endpoint = JSON.parse(await readFile(notifyFile, "utf8"));
    const target = new URL(endpoint.url);
    if (
      target.protocol === "http:" &&
      target.hostname === "127.0.0.1" &&
      /^\/[0-9a-f]{64}$/u.test(target.pathname)
    )
      return endpoint;
  } catch {
    // Outside iori, or between Hosts.
  }
}

async function post(action, payload, signal, notifyFile) {
  // The same CLI can outlive its Host and connect to a new secret and port.
  const endpoint = await readNotifyEndpoint(notifyFile);
  if (!endpoint) return;
  try {
    return await new Promise((resolve) => {
      const req = request(
        new URL(endpoint.url + "/" + action),
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            resolve(
              action === "poll" && res.statusCode === 410
                ? { kind: "revoked" }
                : undefined,
            );
            return;
          }
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (body += chunk));
          res.once("error", () => resolve());
          res.once("end", () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve();
            }
          });
        },
      );
      req.once("error", () => resolve());
      req.end(JSON.stringify(payload));
    });
  } catch {
    // Never expose the URL in errors or in CLI output.
  }
}

export const notifyPoll = (payload, signal, notifyFile) =>
  post("poll", payload, signal, notifyFile);
export const notifyAck = (payload, signal, notifyFile) =>
  post("ack", payload, signal, notifyFile);
export const notifyClaim = (payload, signal, notifyFile) =>
  post("claim", payload, signal, notifyFile);
