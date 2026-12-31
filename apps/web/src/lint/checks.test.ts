import { describe, test } from "bun:test";
import path from "node:path";
import { allowedNear, lineOf, report, SRC, sources } from "./source";

/**
 * Lint for the browser checks CI runs on the built site. Each rule closes a way
 * a check went flaky before: passing on a fast machine and failing on a busy
 * runner, and then passing again on a rerun, so the race it found was never fixed.
 */

const CLOCK_ALLOW = "clock-allow:";
/** A sleep in any of its spellings: Playwright's, Bun's, a timer wrapped in a promise, or the promise timers. */
const SLEEP = /\bwaitForTimeout\(|\bBun\.sleep(?:Sync)?\(|\bnew Promise\b[^;]{0,160}?\bsetTimeout\(|["'](?:node:)?timers\/promises["']/g;

describe("browser checks lint", () => {
  test("built browser checks open pages with the shared Safari index budget", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(["../scripts"], "**/*.ts")) {
      if (file === "../scripts/checkedPage.ts" || file.includes("/og/") || file.includes("/aero/bench/")) continue;
      for (const match of text.matchAll(/\.newPage\s*\(/g)) {
        violations.push(`${file}:${lineOf(text, match.index)} use checkedPage from scripts/checkedPage.ts so every card gets the Safari index budget.`);
      }
    }
    report(violations);
  });

  test("checks wait on the page, not the clock", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(["../scripts"], "**/*.ts")) {
      // The share image captures time their frames for a picture, and CI does not run them.
      if (file.includes("/og/")) continue;
      for (const match of text.matchAll(SLEEP)) {
        if (allowedNear(text, match.index, CLOCK_ALLOW)) continue;
        violations.push(
          `${path.normalize(path.join("apps/web/src", file))}:${lineOf(text, match.index)} sleeps, which is too short on a busy CI runner and too long on a fast one. ` +
            "Wait for what the page shows (a locator, waitForFunction, or comesTrue). Where time itself is the point, the reader's own " +
            `pacing or a span in which something must not happen, say so in a \`${CLOCK_ALLOW} <reason>\` comment.`,
        );
      }
    }
    report(violations);
  });

  test("CI never retries or ignores a failed step", async () => {
    const violations: string[] = [];
    const github = path.join(SRC, "../../../.github");
    const workflows = [...new Bun.Glob("workflows/*.{yml,yaml}").scanSync({ cwd: github })];
    if (workflows.length === 0) throw new Error("Found no workflows to lint under .github.");
    const files = [...workflows, ...new Bun.Glob("actions/**/*.{yml,yaml}").scanSync({ cwd: github })];
    for (const name of files) {
      const text = await Bun.file(path.join(github, name)).text();
      for (const match of text.matchAll(/continue-on-error:\s*(?!["']?false\b)\S|uses:\s*\S*retry\S*|--retries\b|\bretry_on\b/gi)) {
        violations.push(
          `.github/${name}:${lineOf(text, match.index)} retries or ignores a failed check, which hides the race it found. ` +
            "Reproduce it with `bun run check:soak <check>` and fix the cause.",
        );
      }
    }
    report(violations);
  });
});
