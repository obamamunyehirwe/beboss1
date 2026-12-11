import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
function readJson(path) {
  try { return JSON.parse(readFileSync(resolve(root, path), "utf8")); }
  catch (error) { throw new Error(`Unable to read ${path}: ${error.message}`); }
}
function readCargoPackageVersion(path, packageName) {
  const source = readFileSync(resolve(root, path), "utf8");
  const packageBlocks = source.split(/^\[\[package\]\]\s*$/m).slice(1);
  const block = packageBlocks.find((entry) => {
    const name = /^name\s*=\s*"([^"]+)"\s*$/m.exec(entry)?.[1];
    return name === packageName;
  });
  const version = block && /^version\s*=\s*"([^"]+)"\s*$/m.exec(block)?.[1];
  if (!version) throw new Error(`Could not find ${packageName} in ${path}`);
  return version;
}
function readCargoTomlVersion(path) {
  const source = readFileSync(resolve(root, path), "utf8");
  // The package version is the first top-level version assignment in this
  // manifest; dependency versions are inline and cannot match this expression.
  const version = /^version\s*=\s*"([^"]+)"\s*$/m.exec(source)?.[1];
  if (!version) throw new Error(`Could not read package version from ${path}`);
  return version;
}

const packageJson = readJson("package.json");
const packageLock = readJson("package-lock.json");
const tauri = readJson("src-tauri/tauri.conf.json");
const desktopBridgeSource = readFileSync(resolve(root, "src/lib/desktop.ts"), "utf8");
const telemetrySource = readFileSync(resolve(root, "src/lib/telemetry.ts"), "utf8");
const runtimeVersion = /version:\s*"([^"]+)"/.exec(desktopBridgeSource)?.[1];
const telemetryVersion = /release:\s*"beboss-desktop@([^"]+)"/.exec(telemetrySource)?.[1];
const versions = {
  "package.json": packageJson.version,
  "package-lock.json": packageLock.packages?.[""]?.version,
  "tauri.conf.json": tauri.version,
  "Cargo.toml": readCargoTomlVersion("src-tauri/Cargo.toml"),
  "Cargo.lock": readCargoPackageVersion("src-tauri/Cargo.lock", "beboss-desktop"),
  "desktop runtime bridge": runtimeVersion,
  "desktop renderer telemetry": telemetryVersion
};
const invalid = Object.entries(versions).filter(([, version]) => !version);
if (invalid.length) throw new Error(`Missing desktop versions: ${invalid.map(([name]) => name).join(", ")}`);

const unique = [...new Set(Object.values(versions))];
if (unique.length !== 1) {
  throw new Error("Desktop release versions are inconsistent:\n" +
    Object.entries(versions).map(([name, version]) => `  ${name}: ${version}`).join("\n"));
}

if (tauri.mainBinaryName !== "BeBoss") {
  throw new Error("tauri.conf.json must explicitly name the native executable BeBoss so the NSIS shortcuts and installer launch target resolve consistently.");
}

console.log(`BeBoss native desktop versions are coherent: ${unique[0]}`);
