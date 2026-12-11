import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// Publishes a tagged macOS or Windows build to the public update feed (gs://<bucket>, read by installed apps through
// https://storage.googleapis.com/<bucket>, see build.publish in package.json).
// Parse the same feed/version formats as the installed update consumer: its own js-yaml and semver.
const updaterRequire = createRequire(createRequire(import.meta.url).resolve("electron-updater"));
const { load } = updaterRequire("js-yaml");
const semver = updaterRequire("semver");

const IMMUTABLE_CACHE = "public,max-age=31536000,immutable";
const MANIFEST_CACHE = "no-cache,max-age=0";
const MAX_POINTER_ATTEMPTS = 4;
const SUPPORTED_MANIFESTS = ["latest-mac.yml", "latest.yml"] as const;
type FeedManifest = (typeof SUPPORTED_MANIFESTS)[number];

/** latest-mac.yml / latest.yml, as electron-builder writes it (parseManifest checks it). */
interface Manifest { version: string; path: string; sha512: string; files: { url: string; sha512: string; size: number }[] }
/** A bucket object's `gcloud storage objects describe`. */
interface ObjectInfo { generation: string | number }

function quoteCmdArg(arg: string): string {
  if (!/[\s"&|<>^()%!]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

function gcloudCommand(args: string[]): { command: string; args: string[]; shell: boolean } {
  if (process.platform === "win32") {
    return { command: "gcloud.cmd", args: args.map(quoteCmdArg), shell: true };
  }
  return { command: "gcloud", args, shell: false };
}

export function gcloud(args: string[]): string {
  const cmd = gcloudCommand(args);
  const result = spawnSync(cmd.command, cmd.args, { encoding: "utf8", maxBuffer: 2 * 1024 * 1024, shell: cmd.shell });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `gcloud exited ${result.status}`);
  return result.stdout;
}

async function hashStream(stream: AsyncIterable<Buffer>): Promise<string> {
  const hash = createHash("sha512");
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("base64");
}

async function remoteHash(url: string): Promise<string> {
  const cmd = gcloudCommand(["storage", "cat", url]);
  const child = spawn(cmd.command, cmd.args, { stdio: ["ignore", "pipe", "pipe"], shell: cmd.shell });
  let diagnostic = "";
  child.stderr.on("data", (chunk) => { diagnostic = `${diagnostic}${chunk}`.slice(-64 * 1024); });
  const finished = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(diagnostic || `gcloud exited ${code}`)));
  });
  const [hash] = await Promise.all([hashStream(child.stdout), finished]);
  return hash;
}

function notFound(error: unknown): boolean {
  return /\b404\b|matched no objects|No URLs matched/i.test(String(error));
}

function preconditionFailed(error: unknown): boolean {
  return /\b412\b|conditionNotMet|Precondition Failed/i.test(String(error));
}

function parseManifest(bytes: Buffer): Manifest {
  const manifest = load(bytes.toString());
  if (!manifest || typeof manifest !== "object" || !semver.valid(manifest.version) || semver.prerelease(manifest.version)) {
    throw new Error("The latest feed must contain a stable semantic version.");
  }
  return manifest;
}

/**
 * Generation preconditions protect object creation and pointer updates, including concurrent tag jobs:
 * https://docs.cloud.google.com/storage/docs/request-preconditions
 * Every versioned file is uploaded once and never replaced; latest-mac.yml moves only forward, last.
 */
export async function publishUpdateFeed({ releaseDir, bucket, manifestName = "latest-mac.yml", expectedVersion }: {
  releaseDir: string;
  bucket?: string;
  manifestName?: string;
  expectedVersion?: string;
}, {
  run = gcloud,
  hashRemote = remoteHash,
  log = console.info,
}: {
  run?: (args: string[]) => string | Promise<string>;
  hashRemote?: (url: string) => Promise<string>;
  log?: (message: string) => void;
} = {}) {
  if (!/^[a-z0-9][a-z0-9._-]+[a-z0-9]$/.test(bucket || "")) throw new Error("A release bucket is required.");
  if (!SUPPORTED_MANIFESTS.includes(manifestName as FeedManifest)) {
    throw new Error(`Unsupported feed manifest: ${manifestName}`);
  }
  const mac = manifestName === "latest-mac.yml";
  const localManifestPath = resolve(releaseDir, manifestName);
  const localManifestBytes = await readFile(localManifestPath);
  const manifest = parseManifest(localManifestBytes);
  if (manifest.version !== expectedVersion) throw new Error("Feed version does not match the package release version.");
  const escapedVersion = manifest.version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expectedName = new RegExp(`^aniwaffle-desktop-character-${escapedVersion}-${mac ? "arm64\\.(?:zip|dmg)" : "x64\\.exe"}$`);
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) throw new Error("The feed contains no installers.");
  const files = new Map();
  for (const file of manifest.files) {
    if (!file || typeof file.url !== "string" || !expectedName.test(file.url) || files.has(file.url) ||
      typeof file.sha512 !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
      !Number.isSafeInteger(file.size) || file.size <= 0) throw new Error("Invalid versioned artifact in the feed.");
    const path = resolve(releaseDir, file.url);
    if ((await stat(path)).size !== file.size || await hashStream(createReadStream(path)) !== file.sha512) {
      throw new Error(`Local artifact does not match the feed: ${file.url}`);
    }
    files.set(file.url, { path, sha512: file.sha512 });
  }
  if (!files.has(manifest.path) || manifest.sha512 !== files.get(manifest.path)!.sha512) {
    throw new Error("The legacy update path/checksum must match a listed artifact.");
  }
  if (mac && !["zip", "dmg"].every((extension) => [...files.keys()].some((name) => name.endsWith(`.${extension}`)))) {
    throw new Error("The macOS feed must contain its ZIP update and DMG installer.");
  }
  if (!mac && ![...files.keys()].some((name) => name.endsWith(".exe"))) {
    throw new Error("The Windows feed must contain its EXE installer.");
  }
  // Blockmaps belong to the same immutable versioned artifact, even though the
  // update manifest does not carry their checksum.
  for (const name of await readdir(releaseDir)) {
    if (!name.endsWith(".blockmap")) continue;
    if (!files.has(name.slice(0, -".blockmap".length))) throw new Error(`Unexpected release blockmap: ${name}`);
    const path = resolve(releaseDir, name);
    files.set(name, { path, sha512: await hashStream(createReadStream(path)) });
  }

  async function describe(url: string): Promise<ObjectInfo | null> {
    let value;
    try { value = JSON.parse(await run(["storage", "objects", "describe", url, "--format=json(generation,size)"])); }
    catch (error) { if (notFound(error)) return null; throw error; }
    if (!value || !/^\d+$/.test(String(value.generation))) throw new Error(`Missing object generation: ${url}`);
    return value;
  }

  async function verifyExisting(url: string, info: ObjectInfo, sha512: string) {
    if (await hashRemote(`${url}#${info.generation}`) !== sha512) {
      throw new Error(`Immutable artifact already exists with different bytes: ${url}. Bump the version.`);
    }
    log(`Identical artifact already published: ${url}`);
  }

  // Every binary finishes before the latest pointer can be changed. Never
  // silently overwrite a same-version ZIP/installer cached by existing users.
  for (const [name, file] of files) {
    const url = `gs://${bucket}/${name}`;
    const existing = await describe(url);
    if (existing !== null) {
      await verifyExisting(url, existing, file.sha512);
      continue;
    }
    try {
      await run(["storage", "cp", "--if-generation-match=0", `--cache-control=${IMMUTABLE_CACHE}`, file.path, url]);
    } catch (error) {
      if (!preconditionFailed(error)) throw error;
      const raced = await describe(url);
      if (raced === null) throw error;
      await verifyExisting(url, raced, file.sha512);
    }
  }

  const pointer = `gs://${bucket}/${manifestName}`;
  for (let attempt = 0; attempt < MAX_POINTER_ATTEMPTS; attempt += 1) {
    const existing = await describe(pointer);
    if (existing !== null) {
      let previousBytes;
      try { previousBytes = Buffer.from(await run(["storage", "cat", `${pointer}#${existing.generation}`])); }
      catch (error) {
        // The generation may have been replaced between describe and read.
        if (notFound(error)) continue;
        throw error;
      }
      const previous = parseManifest(previousBytes);
      if (semver.gt(previous.version, manifest.version)) {
        log(`Latest feed already points to newer ${previous.version}; keeping it.`);
        return { published: false, reason: "newer-version", version: previous.version };
      }
      if (previous.version === manifest.version) {
        if (!previousBytes.equals(localManifestBytes)) throw new Error("Same-version feed differs. Bump the version instead of replacing it.");
        log(`Identical ${manifestName} is already published.`);
        return { published: false, reason: "identical", version: manifest.version };
      }
    }
    try {
      await run(["storage", "cp", `--if-generation-match=${existing?.generation ?? 0}`,
        `--cache-control=${MANIFEST_CACHE}`, localManifestPath, pointer]);
      log(`Published ${manifestName} for ${manifest.version}.`);
      return { published: true, version: manifest.version };
    } catch (error) {
      if (!preconditionFailed(error)) throw error;
      // Re-read and compare the winning version before attempting another CAS.
    }
  }
  throw new Error("Latest feed changed repeatedly; retry this release without replacing artifacts.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    "release-dir": { type: "string" }, bucket: { type: "string" }, manifest: { type: "string" }, version: { type: "string" },
  } });
  if (!values["release-dir"]) throw new Error("--release-dir is required.");
  await publishUpdateFeed({
    releaseDir: values["release-dir"],
    bucket: values.bucket,
    manifestName: values.manifest ?? "latest-mac.yml",
    expectedVersion: values.version,
  });
}
