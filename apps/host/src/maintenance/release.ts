import {
  compareVersions,
  parseReleaseChannels,
  releaseVersion,
  type UpdateChannel,
} from "@iori/protocol";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile, open, mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  ByteLimitError,
  readBoundedResponseBytes,
} from "../resource-limits.ts";

const MANIFEST_BYTES = 1024 * 1024;
const SIGNATURE_BYTES = 64 * 1024;

export interface HostRelease {
  version: string;
  terminalDaemonProtocol: number;
  asset: { name: string; size: number; sha256: string };
}
export class ReleaseFailure extends Error {
  readonly reason: "source" | "verification" | "download";
  constructor(reason: "source" | "verification" | "download") {
    super(reason);
    this.reason = reason;
  }
}
export class ChannelIndexMissing extends ReleaseFailure {}

export class ReleaseSource {
  readonly root: string;
  constructor(root: string) {
    this.root = root;
  }
  async get(version: string | undefined, name: string): Promise<Response> {
    const source = (
      await readFile(join(this.root, "release-source.txt"), "utf8")
    ).trim();
    const base = new URL(source + "/");
    let url = new URL(
      version
        ? `download/v${encodeURIComponent(version)}/${name}`
        : `latest/download/${name}`,
      base,
    );
    const visited = new Set<string>();
    try {
      const redirectHosts: string[] = JSON.parse(
        await readFile(join(this.root, "release-redirect-hosts.json"), "utf8"),
      );
      for (;;) {
        if (
          !allowedReleaseUrl(url, base, redirectHosts) ||
          visited.has(url.href)
        )
          throw new ReleaseFailure("source");
        visited.add(url.href);
        const response = await fetch(url, { redirect: "manual" });
        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.has("location")
        ) {
          await response.body?.cancel();
          url = new URL(response.headers.get("location")!, url);
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          if (name === "channels.json" && response.status === 404)
            throw new ChannelIndexMissing("source");
          throw new ReleaseFailure("source");
        }
        return response;
      }
    } catch (error) {
      if (error instanceof ReleaseFailure) throw error;
      throw new ReleaseFailure("source");
    }
  }
  async #signed(
    version: string | undefined,
    name: string,
    expectedHash?: string,
  ) {
    // Only the index itself can be absent. A missing signature must fail.
    const response = await this.get(version, name);
    const [bytes, signature] = await Promise.all([
      readBoundedResponseBytes(response, MANIFEST_BYTES),
      this.get(version, name + ".sig").then((signature) =>
        readBoundedResponseBytes(signature, SIGNATURE_BYTES),
      ),
    ]).catch((error: unknown) => {
      if (error instanceof ByteLimitError)
        throw new ReleaseFailure("verification");
      throw error;
    });
    try {
      const key = Buffer.from(
        (
          await readFile(join(this.root, "release-public-key.txt"), "utf8")
        ).trim(),
        "base64",
      );
      const publicKey = createPublicKey({
        key: Buffer.concat([
          Buffer.from("302a300506032b6570032100", "hex"),
          key,
        ]),
        format: "der",
        type: "spki",
      });
      if (!verify(null, bytes, publicKey, signature))
        throw new Error("signature");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (expectedHash && sha256 !== expectedHash.toLowerCase())
        throw new ReleaseFailure("verification");
      return { data: JSON.parse(bytes.toString("utf8")), sha256 };
    } catch {
      throw new ReleaseFailure("verification");
    }
  }
  async #latestTag() {
    const source = new URL(
      (await readFile(join(this.root, "release-source.txt"), "utf8")).trim(),
    );
    if (
      source.origin !== "https://github.com" ||
      !/^\/[\w.-]+\/[\w.-]+\/releases$/u.test(source.pathname)
    )
      throw new ReleaseFailure("source");
    const response = await fetch(
      "https://api.github.com/repos" + source.pathname + "?per_page=100",
      { redirect: "error" },
    );
    if (!response.ok) throw new ReleaseFailure("source");
    const releases = (await response.json()) as {
      draft: boolean;
      tag_name: string;
    }[];
    let latest: string | undefined;
    for (const release of releases) {
      if (
        release.draft !== false ||
        typeof release.tag_name !== "string" ||
        !release.tag_name.startsWith("v")
      )
        continue;
      try {
        const tag = releaseVersion(release.tag_name.slice(1));
        if (!latest || compareVersions(tag, latest) > 0) latest = tag;
      } catch {
        continue;
      }
    }
    if (!latest) throw new ReleaseFailure("source");
    return latest;
  }
  async channel(channel: UpdateChannel, allowLegacy = false) {
    const tag =
      channel === "prerelease"
        ? await this.#latestTag().catch(() => {
            throw new ReleaseFailure("source");
          })
        : undefined;
    const index = await this.#signed(tag, "channels.json").catch((error) => {
      if (error instanceof ChannelIndexMissing && allowLegacy) return undefined;
      throw error;
    });
    if (!index) {
      const { data, sha256 } = await this.#signed(tag, "release.json");
      try {
        const version = releaseVersion(data.version);
        if (tag && version !== tag) throw new ReleaseFailure("verification");
        return { generation: undefined, version, manifestSha256: sha256 };
      } catch {
        throw new ReleaseFailure("verification");
      }
    }
    try {
      const manifest = parseReleaseChannels(index.data);
      const { generation, stable, prerelease } = manifest;
      const selected =
        channel === "prerelease" &&
        prerelease &&
        compareVersions(prerelease.version, stable.version) > 0
          ? prerelease
          : stable;
      return { generation, manifest, ...selected };
    } catch {
      throw new ReleaseFailure("verification");
    }
  }
  async manifest(
    version: string,
    product: "host" | "web" = "host",
    expectedHash?: string,
  ): Promise<HostRelease> {
    const { data: manifest } = await this.#signed(
      version,
      "release.json",
      expectedHash,
    );
    try {
      if (
        product === "web" &&
        !(
          (process.platform === "darwin" && process.arch === "arm64") ||
          (["win32", "linux"].includes(process.platform) &&
            process.arch === "x64")
        )
      )
        throw new ReleaseFailure("verification");
      const name =
        process.platform === "win32"
          ? `iori-${product}-windows-x64.zip`
          : process.platform === "darwin"
            ? `iori-${product}-macos-arm64.tar.gz`
            : `iori-${product}-linux-x64.tar.gz`;
      const asset = manifest.assets.find(
        (item: { name: string }) => item.name === name,
      );
      if (
        // The release server is an external trust boundary: a different signed tag must not install a different version.
        // eslint-disable-next-line iori/no-stored-value-rejection -- External release metadata, not an iori storage record.
        manifest.version !== version ||
        !Number.isSafeInteger(manifest.terminalDaemonProtocol) ||
        !asset ||
        !Number.isSafeInteger(asset.size) ||
        asset.size <= 0 ||
        !/^[a-f0-9]{64}$/.test(asset.sha256)
      )
        throw new Error("manifest");
      return {
        version,
        terminalDaemonProtocol: manifest.terminalDaemonProtocol,
        asset,
      };
    } catch {
      throw new ReleaseFailure("verification");
    }
  }
  async download(
    release: HostRelease,
    directory: string,
    progress: (received: number, total: number) => void,
  ) {
    const response = await this.get(release.version, release.asset.name);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const destination = join(directory, release.asset.name);
    const file = await open(destination, "w", 0o600);
    let received = 0;
    const hash = createHash("sha256");
    try {
      if (!response.body) throw new ReleaseFailure("download");
      for await (const chunk of response.body) {
        received += chunk.length;
        if (received > release.asset.size)
          throw new ReleaseFailure("verification");
        hash.update(chunk);
        await file.writeFile(chunk);
        progress(received, release.asset.size);
      }
      if (
        received !== release.asset.size ||
        hash.digest("hex") !== release.asset.sha256
      )
        throw new ReleaseFailure("verification");
      return destination;
    } catch (error) {
      if (error instanceof ReleaseFailure) throw error;
      throw new ReleaseFailure("download");
    } finally {
      await file.close();
    }
  }
}

export function allowedReleaseUrl(
  url: URL,
  source: URL,
  redirectHosts: readonly string[],
): boolean {
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    (url.origin === source.origin ||
      (!url.port && redirectHosts.includes(url.hostname)))
  );
}
