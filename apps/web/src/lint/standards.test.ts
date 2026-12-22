import { describe, expect, test } from "bun:test";
import path from "node:path";
import { allowedNear, cssRules, declarations, lineOf, PORTABLE_IMPORTS, report, sources, stripCssComments } from "./source";
import { unservedWorkers } from "./syntax";

/**
 * Standards lint for the house rules that no off-the-shelf linter knows. Each
 * failure names the file and line and says how to fix it. Live is where new components land, so most rules aim there.
 */

const OWNED_DIRS = ["app", "studio", "experimental", "live", "lib", "gpu", "lint"];
const STYLED_DIRS = ["app", "studio", "experimental", "live"];
/** Shared parts Live components build on; each component decides what its own motion does. */
const KIT = "live/kit";

describe("standards lint: Live components", () => {
  test("Live components stay portable and never reach into the app, studio, or Experimental", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(["live"], "**/*.{ts,tsx}")) {
      const previewLike = /(^|\/)(preview\.tsx|family\.ts)$/.test(file);
      for (const match of text.matchAll(/^\s*import\s+(type\s+)?[^"']*?["']([^"']+)["']/gm)) {
        const [, typeOnly, specifier] = match;
        if (PORTABLE_IMPORTS.some(allowed => allowed.test(specifier!))) {
          if (specifier!.startsWith(".")) {
            const target = path.normalize(path.join(path.dirname(file), specifier!));
            if (target.startsWith("live/")) continue;
          } else {
            continue;
          }
        }
        if (specifier === "@/lib/types" && typeOnly && previewLike) continue;
        violations.push(
          `${file}:${lineOf(text, match.index!)} imports "${specifier}". Live components ship on their own: ` +
            "use React, @react-playground packages, @/gpu, or other Live code. Previews may `import type` from @/lib/types.",
        );
      }
    }
    report(violations);
  });

  test("Live components that move honor prefers-reduced-motion", async () => {
    const files = await sources(["live"], "**/*.{ts,tsx,css}");
    const folders = new Map<string, typeof files>();
    for (const source of files) {
      const folder = path.dirname(source.file);
      folders.set(folder, [...(folders.get(folder) ?? []), source]);
    }
    const violations: string[] = [];
    for (const [folder, folderFiles] of folders) {
      if (folder === KIT) continue;
      const moving = folderFiles.find(({ text }) =>
        /\btransition\s*:|\banimation\s*:|requestAnimationFrame\(|\b(?:visibleLoop|pausableLoop)\b[^;]*from\s*["'](?:[^"']*kit\/visibleLoop|@\/gpu)["']|\.animate\(/.test(stripCssComments(text)),
      );
      if (!moving) continue;
      if (folderFiles.some(({ text }) => /prefers-reduced-motion|useReducedMotion/.test(text))) continue;
      violations.push(
        `${folder} animates (${moving.file}) but never checks prefers-reduced-motion. ` +
          "Turn transitions off in a `@media (prefers-reduced-motion: reduce)` block, or skip the effect in code.",
      );
    }
    report(violations);
  });
  test("Live components lay out in their card's box, never the viewport", async () => {
    const violations: string[] = [];
    const viewport =
      /(?<![\w-])\d*\.?\d+[dsl]?v(?:w|h|i|b|min|max)\b|\bposition\s*[:=]\s*["']?fixed\b|setProperty\(\s*["']position["']\s*,\s*["']fixed/g;
    for (const { file, text } of await sources(["live"], "**/*.{ts,tsx,css}")) {
      const comments = file.endsWith(".css") ? /\/\*[\s\S]*?\*\//g : /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
      const code = text.replace(comments, comment => comment.replace(/[^\n]/g, " "));
      for (const match of code.matchAll(viewport)) {
        if (allowedNear(text, match.index, "lint-allow:")) continue;
        violations.push(
          `${file}:${lineOf(code, match.index)} uses "${match[0]}". A card lays its preview out in the card's box, ` +
            "as a grid tile, in flight, and as a page: size from it with %, or cqw/cqh under `container-type: size`.",
        );
      }
    }
    report(violations);
  });
});

describe("standards lint: touch", () => {
  test("a finger on a Live surface can still page the deck; touch-action: none is held only mid-gesture", async () => {
    const violations: string[] = [];
    const advice =
      "On a phone a swipe that starts there never scrolls, and Safari can keep the region after the style goes. " +
      "Gate it on a gesture state (`[data-panning]`), cancel touchmove instead, or add `lint-allow: <reason>`.";
    for (const { file, text } of await sources(["app", "live"], "**/*.css")) {
      for (const rule of cssRules(text)) {
        if (rule.body.includes("lint-allow:") || rule.selector.includes("[data-")) continue;
        if (declarations(rule.body, "touch-action").includes("none")) {
          violations.push(`${file}:${rule.line} sets touch-action: none on "${rule.selector}". ${advice}`);
        }
      }
    }
    for (const { file, text } of await sources(["app", "live"], "**/*.tsx")) {
      for (const match of text.matchAll(/\btouchAction\s*:\s*["']none["']/g)) {
        if (allowedNear(text, match.index!, "lint-allow:")) continue;
        violations.push(`${file}:${lineOf(text, match.index!)} sets touch-action: none inline. ${advice}`);
      }
    }
    report(violations);
  });
});

describe("standards lint: CSS", () => {
  test("hover styles only apply on devices that can hover, so taps never stick", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(STYLED_DIRS, "**/*.css")) {
      for (const { selector, line } of ungatedHoverRules(text)) {
        violations.push(
          `${file}:${line} styles "${selector}" outside \`@media (hover: hover)\`; on touch screens the hover state sticks after a tap.`,
        );
      }
    }
    report(violations);
  });

  test("animated filters settle on `filter: none`, never `blur(0)`", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(STYLED_DIRS, "**/*.css")) {
      for (const rule of cssRules(text)) {
        if (/\bblur\(\s*0(px)?\s*\)/.test(stripCssComments(rule.body))) {
          violations.push(
            `${file}:${rule.line} ends a filter on blur(0). Safari keeps that layer blurred after the animation, ` +
              "so text stays soft; use `filter: none`, which animates the same.",
          );
        }
      }
    }
    report(violations);
  });

  test("animations that end unblurred hold no fill, so no filter outlives them", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(STYLED_DIRS, "**/*.css")) {
      const clean = stripCssComments(text);
      const endsUnblurred = new Set<string>();
      for (const match of clean.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
        const last = cssRules(match[2]!).filter(step => /^(to|100%)$/.test(step.selector)).at(-1);
        if (last && /\bfilter\s*:\s*(none|blur\(\s*0(px)?\s*\))/.test(last.body)) endsUnblurred.add(match[1]!);
      }
      for (const rule of cssRules(text)) {
        for (const animation of declarations(rule.body, "animation(?:-name)?")) {
          const name = animation.split(/[\s,]+/).find(word => endsUnblurred.has(word));
          const fill = declarations(rule.body, "animation-fill-mode")[0] ?? animation;
          if (name && /\b(both|forwards)\b/.test(fill)) {
            violations.push(
              `${file}:${rule.line} holds the end of "${name}", whose filter ends unblurred. Safari can keep that ` +
                "layer blurred; use `backwards` fill, or drop the filter from the last keyframe.",
            );
          }
        }
      }
    }
    report(violations);
  });

  test("light-dark() picks between two whole colors, never two numbers", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(STYLED_DIRS, "**/*.css")) {
      for (const rule of cssRules(text)) {
        if (/\blight-dark\(\s*-?[\d.]+%?\s*,/.test(stripCssComments(rule.body))) {
          violations.push(
            `${file}:${rule.line} passes numbers to light-dark(). It takes two colors, so the browser drops the ` +
              "whole declaration and the property falls back (often to black); write `light-dark(rgb(… / 0.2), rgb(… / 0.6))`.",
          );
        }
      }
    }
    report(violations);
  });
});

describe("standards lint: code", () => {
  test("workers run from a file the site serves, since its security policy refuses one built from a blob", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(OWNED_DIRS, "**/*.{ts,tsx}")) {
      for (const index of unservedWorkers(file, text)) {
        violations.push(
          `${file}:${lineOf(text, index)} starts a worker that is not a file of its own. The live site refuses one built from generated code, though it runs in dev and in the browser checks. ` +
            'Put its code in a file and start it with `new Worker(new URL("./name.ts", import.meta.url), { type: "module" })`.',
        );
      }
    }
    report(violations);
  });

  test("the worker rule sees generated code however it is spelled, and leaves other object URLs alone", () => {
    const refused = [
      "new Worker(URL.createObjectURL(new Blob([code])));",
      "const url = URL.createObjectURL(blob); const worker = new window.Worker(url, { type: 'module' });",
      "new SharedWorker(`data:text/javascript,${code}`);",
      "new Worker(new URL(URL.createObjectURL(blob), import.meta.url));",
      'import Solver from "./solver.ts?worker&inline";',
      'export { default } from "./solver.ts?worker&inline";',
      'const Solver = await import("./solver.ts?worker");',
    ];
    for (const code of refused) expect(unservedWorkers("sample.ts", code), code).toHaveLength(1);
    const allowed = [
      'new Worker(new URL("./solver.ts", import.meta.url), { type: "module" });',
      "image.src = URL.createObjectURL(blob);",
      "link.href = URL.createObjectURL(new Blob([csv])); link.download = 'data.csv';",
    ];
    for (const code of allowed) expect(unservedWorkers("sample.ts", code), code).toEqual([]);
  });

  test("no commented-out code; delete it, git keeps the history", async () => {
    const violations: string[] = [];
    const code = /^\s*\/\/\s*(import\s|export\s|const\s|let\s|var\s|return\b|await\s|if\s*\(|for\s*\(|[\w$.]+\s*=\s|[\w$.]+\(.*\);\s*$)/;
    for (const { file, text } of await sources(OWNED_DIRS, "**/*.{ts,tsx}")) {
      text.split("\n").forEach((line, index) => {
        if (code.test(line)) violations.push(`${file}:${index + 1} is commented-out code: ${line.trim()}`);
      });
    }
    report(violations);
  });
});

/** Rules whose selector uses :hover without an enclosing `@media (hover: hover)`. */
function ungatedHoverRules(text: string): { selector: string; line: number }[] {
  const clean = stripCssComments(text);
  const found: { selector: string; line: number }[] = [];
  const gated: boolean[] = [];
  let prelude = "";
  let preludeStart = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (ch === "{") {
      const head = prelude.trim();
      const opensGate = /^@media[^{]*\(\s*hover\s*:\s*hover\s*\)/.test(head);
      const inside = gated.at(-1) ?? false;
      if (!inside && !head.startsWith("@") && /:hover\b/.test(head)) {
        found.push({ selector: head.replace(/\s+/g, " "), line: lineOf(clean, preludeStart) });
      }
      gated.push(inside || opensGate);
      prelude = "";
    } else if (ch === "}" || ch === ";") {
      if (ch === "}") gated.pop();
      prelude = "";
    } else {
      if (!prelude.trim()) preludeStart = i;
      prelude += ch;
    }
  }
  return found;
}
