import { once } from "node:events";
import { createServer } from "node:net";

// The command stays blocked until the test has received the Host responses.
export async function holdCommand(t) {
  const sockets = [];
  const server = createServer((socket) => sockets.push(socket));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const release = () => {
    t.signal.removeEventListener("abort", release);
    if (server.listening) server.close();
    for (const socket of sockets) socket.end();
  };
  t.signal.addEventListener("abort", release, { once: true });
  return {
    port: server.address().port,
    blocked: once(server, "connection"),
    release,
  };
}
