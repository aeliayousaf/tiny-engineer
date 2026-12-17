/**
 * Once-per-day morning boot: welcome line → deploy X HUD → announce feed.
 * Spawned by debug-hub POST /boot-speak (dashboard WebView on login).
 */
import { speakToRobot } from "./speak.mjs";
import { resolvePanel, spawnPanelWindow, panelHubBase } from "./panels.mjs";

const WELCOME =
  process.env.TINY_ENGINEER_BOOT_WELCOME ||
  "Welcome back, Sire. All systems are online.";
const DEPLOY_LINE =
  process.env.TINY_ENGINEER_BOOT_X_LINE ||
  "Deploying your X feed for the latest news.";

async function deployX() {
  const resolved = resolvePanel("x");
  if (!resolved.ok) {
    return { ok: false, error: resolved.error || "unknown panel" };
  }
  // Prefer hub so openPanels tracking stays correct; fall back to local spawn.
  try {
    const res = await fetch(`${panelHubBase()}/panel/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "x" }),
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: true, via: "hub", ...body };
    }
  } catch {
    /* hub race — spawn directly */
  }
  return { ...spawnPanelWindow(resolved), via: "local" };
}

async function main() {
  await speakToRobot(WELCOME, "talking");
  const opened = await deployX();
  if (!opened.ok) {
    console.error("boot-morning: X deploy failed:", opened.error || opened);
  }
  await speakToRobot(DEPLOY_LINE, "talking");
  console.log(
    JSON.stringify({
      ok: true,
      x: !!opened.ok,
      via: opened.via || null,
    })
  );
}

main().catch((err) => {
  console.error(String(err?.message || err));
  process.exit(1);
});
