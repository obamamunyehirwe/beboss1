import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TARGETS = Object.freeze({
  mac: Object.freeze({
    platform: "darwin",
    label: "macOS",
    bundles: "dmg",
    command: "npm run dist:mac"
  }),
  linux: Object.freeze({
    platform: "linux",
    label: "Linux",
    bundles: "appimage,deb",
    command: "npm run dist:linux"
  })
});

export function resolveTargetBuild(target, hostPlatform = process.platform) {
  const config = TARGETS[target];
  if (!config) {
    throw new Error(
      `Unknown desktop build target "${target}". Use "mac" or "linux".`
    );
  }

  if (hostPlatform !== config.platform) {
    const host = hostPlatform === "win32"
      ? "Windows"
      : hostPlatform === "darwin"
        ? "macOS"
        : hostPlatform === "linux"
          ? "Linux"
          : hostPlatform;

    throw new Error(
      `${config.label} installers must be built on ${config.label}, not ${host}. ` +
      `Tauri cannot create a native ${config.bundles} bundle from this host. ` +
      `Run "${config.command}" on a ${config.label} machine, or use the ` +
      "`.github/workflows/build-desktop-multiplatform.yml` GitHub Actions workflow."
    );
  }

  return config;
}

async function main() {
  const target = process.argv[2]?.toLowerCase();

  let config;
  try {
    // Check the host first so a Windows invocation explains the real limitation
    // before telemetry or bundling commands can obscure the error.
    config = resolveTargetBuild(target);
  } catch (error) {
    console.error(`\nDesktop packaging error: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  // Run validation in this process so configured DSNs are inherited by Tauri.
  await import("./validate-production-telemetry.mjs");

  const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = spawnSync(
    "npx",
    ["tauri", "build", "--bundles", config.bundles],
    {
      cwd: desktopRoot,
      env: process.env,
      stdio: "inherit"
    }
  );

  if (result.error) {
    console.error(`Failed to start the Tauri build: ${result.error.message}`);
    process.exitCode = 1;
    return;
  }

  process.exitCode = result.status ?? 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await main();
}
