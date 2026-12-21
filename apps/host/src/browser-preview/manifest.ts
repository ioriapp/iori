import type { BrowserPreviewPlatform } from "@iori/protocol";

export type Manifest = {
  version: string;
  url: string;
  executable: string;
  bytes: number;
  extractedBytes: number;
  sha256: string;
};

// Chrome for Testing stable. Size and hash cover the whole ZIP.
function chrome(
  platform: string,
  bytes: number,
  extractedBytes: number,
  sha256: string,
): Manifest {
  const version = "159.0.8154.112";
  const folder = "chrome-headless-shell-" + platform;
  return {
    version,
    bytes,
    extractedBytes,
    sha256,
    url: `https://storage.googleapis.com/chrome-for-testing-public/${version}/${platform}/${folder}.zip`,
    executable: `${folder}/chrome-headless-shell${platform === "win64" ? ".exe" : ""}`,
  };
}
const releases: Partial<Record<BrowserPreviewPlatform, Manifest>> = {
  "linux-x64": chrome(
    "linux64",
    131970436,
    294196399,
    "698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802",
  ),
  "linux-arm64": chrome(
    "linux-arm64",
    130065932,
    294827402,
    "c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00",
  ),
  "win32-x64": chrome(
    "win64",
    130120919,
    301466195,
    "7ad3b156ffc0c19e6cb6ecb2767c00b4d97496425d1792688e1a98bed58e8ccd",
  ),
  "darwin-arm64": chrome(
    "mac-arm64",
    105866992,
    216445565,
    "8f64b835cbc04ab0a6f6cf014fcf5b1acd97bc386045e96d5e3d8fddc9714a54",
  ),
};
const target = `${process.platform}-${process.arch}` as BrowserPreviewPlatform;
export const platform = releases[target] ? target : "unsupported";
export const release = releases[platform];
