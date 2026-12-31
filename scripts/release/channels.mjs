import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseReleaseChannels } from "../../packages/protocol/src/maintenance.ts";
import { releaseSource, root } from "./common.mjs";
import { githubRequest } from "./github.mjs";
import { signingKeyPath } from "./manifest.mjs";
import { highestPublishedVersion } from "./publication-checks.mjs";

export const channelAssets = ["channels.json", "channels.json.sig"];

async function signingKeys() {
  const raw = await readFile(path.join(root, "release-public-key.txt"), "utf8");
  const publicKey = createPublicKey({
    format: "jwk",
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: Buffer.from(raw, "base64").toString("base64url"),
    },
  });
  return { publicKey, privateKey: await readFile(signingKeyPath) };
}

function verifyJson([bytes, signature], publicKey) {
  if (!bytes || !signature || !verify(null, bytes, publicKey, signature))
    throw new Error("Release signature verification failed");
  return JSON.parse(bytes.toString("utf8"));
}

export function verifyChannels(pair, publicKey) {
  return parseReleaseChannels(verifyJson(pair, publicKey));
}

function entry(version, pair, publicKey) {
  if (verifyJson(pair, publicKey).version !== version)
    throw new Error("Release version mismatch");
  return {
    version,
    notesUrl: `${releaseSource}/tag/v${version}`,
    manifestSha256: createHash("sha256").update(pair[0]).digest("hex"),
  };
}

function highest(releases) {
  const version = highestPublishedVersion(releases);
  return releases.find((r) => !r.draft && r.tag_name === `v${version}`);
}

async function downloadPair(release, name, request) {
  return Promise.all(
    [name, name + ".sig"].map(async (file) => {
      const asset = release.assets.find((a) => a.name === file);
      if (!asset) throw new Error(`${file} not found on ${release.tag_name}`);
      return request(`/releases/assets/${asset.id}`, "GET", undefined, {
        accept: "application/octet-stream",
        binaryResponse: true,
      });
    }),
  );
}

// Only the signed release metadata binds a version to its release.json bytes.
// The GitHub release list is used to locate those files.
export async function buildChannels({
  releases,
  version,
  directory,
  keys,
  request = githubRequest,
}) {
  const { publicKey, privateKey } = keys ?? (await signingKeys());
  const latest = highest(releases);
  const promoting = !directory;
  const stable = promoting
    ? releases.find((r) => !r.draft && r.tag_name === `v${version}`)
    : highest(releases.filter((r) => !r.prerelease));
  if (!stable || !latest) throw new Error("Stable Release not found");
  // A promotion interrupted between asset renames can leave only one file.
  // Never use a partial pair as the source of channel or release information.
  const previous = channelAssets.every((name) =>
    latest.assets.some((a) => a.name === name),
  )
    ? verifyChannels(
        await downloadPair(latest, channelAssets[0], request),
        publicKey,
      )
    : undefined;
  const stableEntry = entry(
    stable.tag_name.slice(1),
    await downloadPair(stable, "release.json", request),
    publicKey,
  );
  const now = Date.now();
  const manifest = {
    schemaVersion: 1,
    generation: Math.max(now, (previous?.generation ?? 0) + 1),
    publishedAt: new Date(now).toISOString(),
    stable: stableEntry,
  };
  if (!promoting) {
    const pair = await Promise.all(
      ["release.json", "release.json.sig"].map((name) =>
        readFile(path.join(directory, name)),
      ),
    );
    manifest.prerelease = entry(version, pair, publicKey);
  } else if (latest.id !== stable.id && latest.prerelease) {
    manifest.prerelease = entry(
      latest.tag_name.slice(1),
      await downloadPair(latest, "release.json", request),
      publicKey,
    );
  }
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
  const pair = [bytes, sign(null, bytes, privateKey)];
  verifyChannels(pair, publicKey);
  if (directory) {
    await Promise.all(
      channelAssets.map((name, i) =>
        writeFile(path.join(directory, name), pair[i]),
      ),
    );
  }
  return { pair, stable, latest };
}

export async function promoteChannels(options) {
  const { pair, stable, latest } = await buildChannels(options);
  const request = options.request ?? githubRequest;
  // A newer prerelease may already exist when a release is promoted.
  for (const release of stable.id === latest.id ? [stable] : [stable, latest]) {
    // Upload both files before removing either published asset. A failed
    // upload leaves the existing signed channel list available for clients.
    const staged = [];
    for (const [i, name] of channelAssets.entries()) {
      const temporary = name + ".next";
      const stale = release.assets.find((asset) => asset.name === temporary);
      if (stale) await request(`/releases/assets/${stale.id}`, "DELETE");
      const asset = await request(
        `${release.upload_url.split("{")[0]}?name=${temporary}`,
        "POST",
        pair[i],
        { binary: true, contentType: "application/octet-stream" },
      );
      staged.push({ id: asset.id, name });
    }
    for (const asset of release.assets.filter((a) =>
      channelAssets.includes(a.name),
    )) {
      await request(`/releases/assets/${asset.id}`, "DELETE");
    }
    for (const { id, name } of staged) {
      await request(`/releases/assets/${id}`, "PATCH", { name });
    }
  }
  return stable;
}
