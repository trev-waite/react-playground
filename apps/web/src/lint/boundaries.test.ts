import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { cssRules, declarations, lineOf, PORTABLE_IMPORTS, report, SRC, sources } from "./source";
import { importedNames, parse } from "./syntax";

const IDEAS = "experimental/ideas";
const SLIDERS_BLOCK = /^const SLIDERS = (\{[^{}]*\});/m;
const SHELL = "live/shells/ConfigurableShell";
const SHELL_PARTS = /\/(?:ProximityControl|scales|icons)$/;

type Import = { file: string; line: number; specifier: string; target: string };

function importsOf(file: string, text: string): Import[] {
  const found: Import[] = [];
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
    const specifier = match[1]!;
    const target = specifier.startsWith("@/")
      ? specifier.slice(2)
      : specifier.startsWith(".")
        ? path.normalize(path.join(path.dirname(file), specifier))
        : specifier;
    found.push({ file, line: lineOf(text, match.index), specifier, target });
  }
  return found;
}

async function ideaSources() {
  const found: { file: string; text: string }[] = [];
  for await (const relative of new Bun.Glob("*/source.tsx").scan({ cwd: path.join(SRC, IDEAS) })) {
    const file = path.join(IDEAS, relative);
    found.push({ file, text: await Bun.file(path.join(SRC, file)).text() });
  }
  return found;
}

function enclosedByFunction(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionLike(parent)) return true;
  }
  return false;
}

function descendants(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    nodes.push(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  return nodes;
}

describe("layer boundaries", () => {
  test("Tiny Worlds model dependencies are deterministic and independent of the browser and renderer", async () => {
    const folder = "live/shaders/TinyWorlds";
    const pending = new Set([folder + "/worlds"]);
    const violations: string[] = [];
    const ambient = new Set([
      "document", "window", "navigator", "globalThis", "performance", "Date", "requestAnimationFrame",
      "setInterval", "setTimeout", "fetch", "WebGLRenderingContext", "WebGL2RenderingContext",
    ]);
    for (const id of pending) {
      const file = id + ".ts";
      const text = await Bun.file(path.join(SRC, file)).text();
      for (const { line, specifier, target } of importsOf(file, text)) {
        if (!target.startsWith(folder + "/") || target === folder + "/render" || !existsSync(path.join(SRC, target + ".ts"))) {
          violations.push(`${file}:${line} imports ${specifier} into scene code`);
        } else pending.add(target);
      }
      const source = parse(file, text);
      for (const node of descendants(source)) {
        if ((ts.isIdentifier(node) && ambient.has(node.text)) ||
          (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === "Math" && node.name.text === "random")) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          violations.push(`${file}:${line} uses ${node.getText(source)}. Use scene time, the shared controller or seeded dice.`);
        }
      }
    }
    report(violations);
  });

  test("the deployable app and its shared code never import the studio or Experimental", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(["app", "lib", "gpu"], "**/*.{ts,tsx}")) {
      for (const { line, specifier, target } of importsOf(file, text)) {
        if (/^(studio|experimental)(\/|$)/.test(target)) {
          violations.push(`${file}:${line} imports "${specifier}". \`vite build\` ships only Live; move shared code to lib/ or live/kit/.`);
        }
      }
    }
    report(violations);
  });

  test("Experimental and the studio borrow only ConfigurableShell's controls, never the card itself", async () => {
    const violations: string[] = [];
    for (const { file, text } of [...(await sources(["experimental", "studio", "app"], "**/*.{ts,tsx}")), ...(await ideaSources())]) {
      for (const { line, specifier, target } of importsOf(file, text)) {
        if (!target.startsWith(SHELL) || SHELL_PARTS.test(target)) continue;
        violations.push(`${file}:${line} imports "${specifier}". ConfigurableShell is its own card; only ProximityControl, scales, and icons are shared.`);
      }
    }
    report(violations);
  });

  test("the studio reaches the local API only through PlaygroundApi", async () => {
    const violations: string[] = [];
    for (const { file, text } of [...(await sources(["app", "studio", "experimental", "live", "lib", "gpu"], "**/*.{ts,tsx}")), ...(await ideaSources())]) {
      for (const match of text.matchAll(/\bfetch\(\s*[`"'](?:https?:\/\/(?:localhost|127\.0\.0\.1)[^/]*|\$\{[^}]*\})?\/api\//g)) {
        violations.push(`${file}:${lineOf(text, match.index)} fetches /api directly; add a method to PlaygroundApi (packages/api) and call it through lib/playgroundApi.ts.`);
      }
    }
    report(violations);
  });

  test("modules in one folder differ by more than letter case, which macOS ignores", async () => {
    const violations: string[] = [];
    const seen = new Map<string, string>();
    for (const { file } of await sources(["app", "studio", "experimental", "live", "lib", "gpu"], "**/*.{ts,tsx}")) {
      const stem = file.replace(/\.tsx?$/, "");
      const other = seen.get(stem.toLowerCase());
      if (other && other !== stem) violations.push(`${file} and ${other} resolve to the same module on macOS; rename one.`);
      seen.set(stem.toLowerCase(), stem);
    }
    report(violations);
  });
});

describe("Experimental ideas", () => {
  test("an idea is one portable source.tsx with one Example and a SLIDERS block the dock can bake", async () => {
    const violations: string[] = [];
    for (const { file, text } of await ideaSources()) {
      if ((text.match(/export\s+function\s+Example\b/g) ?? []).length !== 1) {
        violations.push(`${file} must have exactly one \`export function Example\`, which Make Live renames.`);
      }
      if (!SLIDERS_BLOCK.test(text)) violations.push(`${file} has no \`const SLIDERS = { … };\`, spaced exactly so, for the dock to bake.`);
      for (const { line, specifier } of importsOf(file, text)) {
        if (!specifier.startsWith(".") && PORTABLE_IMPORTS.some(allowed => allowed.test(specifier))) continue;
        violations.push(`${file}:${line} imports "${specifier}". An idea ships as one file: use React, @react-playground packages, @/gpu, vgpu, or @/live/ code.`);
      }
    }
    report(violations);
  });

  test("an idea's project.json matches its source: the dock's sliders are SLIDERS keys, and the digest is current", async () => {
    const violations: string[] = [];
    for (const { file, text } of await ideaSources()) {
      const project = path.join(SRC, path.dirname(file), "project.json");
      if (!existsSync(project)) continue;
      const { draft, sourceDigest } = (await Bun.file(project).json()) as { draft: { sliders: { id: string }[] }; sourceDigest: string };
      if (new Bun.CryptoHasher("sha256").update(text).digest("hex") !== sourceDigest) {
        violations.push(`${path.dirname(file)}: project.json is behind source.tsx. Run \`bun run dev\`, then \`curl localhost:3001/api/ideas\`, which updates it.`);
      }
      const block = SLIDERS_BLOCK.exec(text)?.[1] ?? "{}";
      const keys = [...block.matchAll(/["']?(\w+)["']?\s*:/g)].map(match => match[1]!);
      for (const { id } of draft.sliders) {
        if (!keys.includes(id)) violations.push(`${path.dirname(file)}: the dock slider "${id}" is not a SLIDERS key (${keys.join(", ")}).`);
      }
    }
    report(violations);
  });
});

describe("WebGPU", () => {
  test("only the GPU host touches navigator.gpu; components start a session with useGpu", async () => {
    const violations: string[] = [];
    for (const { file, text } of [...(await sources(["app", "studio", "experimental", "live", "lib"], "**/*.{ts,tsx}")), ...(await ideaSources())]) {
      if (!text.includes("navigator")) continue;
      const syntax = parse(file, text);
      for (const node of descendants(syntax)) {
        if (!ts.isPropertyAccessExpression(node) || node.name.text !== "gpu" || !/\bnavigator\b/.test(node.expression.getText(syntax))) continue;
        violations.push(`${file}:${lineOf(text, node.getStart(syntax))} reads navigator.gpu; call useGpu from @/gpu.`);
      }
    }
    report(violations);
  });

  test("vgpu and GPU constants are used only inside functions, since neither exists until WebGPU has loaded", async () => {
    const violations: string[] = [];
    for (const { file, text } of await gpuSources()) {
      const syntax = parse(file, text);
      const imported = importedNames(syntax, "vgpu");
      for (const node of descendants(syntax)) {
        if (!ts.isIdentifier(node) || enclosedByFunction(node)) continue;
        const called = ts.isCallExpression(node.parent) && node.parent.expression === node && imported.includes(node.text);
        const constant = /^GPU(?:TextureUsage|BufferUsage|ShaderStage|MapMode|ColorWrite)$/.test(node.text) && !ts.isTypeReferenceNode(node.parent);
        if (called || constant) violations.push(`${file}:${lineOf(text, node.getStart(syntax))} uses ${node.text} at module scope; move it into \`start\`.`);
      }
    }
    report(violations);
  });

  test("onResize only stores the size; the frame loop rebuilds, since a frame inside onResize throws", async () => {
    const violations: string[] = [];
    for (const { file, text } of await gpuSources()) {
      const syntax = parse(file, text);
      const imported = importedNames(syntax, "vgpu");
      for (const call of descendants(syntax)) {
        if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "onResize") continue;
        for (const inner of call.arguments.flatMap(descendants)) {
          if (!ts.isCallExpression(inner)) continue;
          const callee = inner.expression;
          const encodes = ts.isIdentifier(callee) ? callee.text === "frame" && imported.includes("frame") : ts.isPropertyAccessExpression(callee) && /^(?:pass|render)$/.test(callee.name.text);
          if (encodes) violations.push(`${file}:${lineOf(text, inner.getStart(syntax))} encodes GPU work inside onResize; store the size there and rebuild at the top of the loop.`);
        }
      }
    }
    report(violations);
  });

  test("nothing that holds a card uses CSS 3D or a blend mode, which blank or break a WebGPU canvas", async () => {
    const violations: string[] = [];
    for (const { file, text } of await sources(["app", "studio"], "**/*.css")) {
      for (const rule of cssRules(text)) {
        const values = ["transform", "perspective", "transform-style", "mix-blend-mode"].flatMap(property =>
          declarations(rule.body, property).map(value => `${property}: ${value}`),
        );
        const bad = values.find(value => /translateZ|translate3d|rotate[XY3]|^perspective: (?!none)|preserve-3d|^mix-blend-mode: (?!normal)/.test(value));
        if (bad) violations.push(`${file}:${rule.line} sets \`${bad}\`; use 2D transforms and \`isolation: isolate\`.`);
      }
    }
    report(violations);
  });

  test("the checks read the GPU components they guard", async () => {
    expect((await gpuSources()).length).toBeGreaterThan(4);
  });
});

async function gpuSources() {
  const files = [...(await sources(["live", "gpu"], "**/*.{ts,tsx}")), ...(await ideaSources())];
  return files.filter(({ file, text }) => /from ["']vgpu["']|\bGPUTextureUsage\b/.test(text) && !file.includes("vgpuLibrary") && !file.includes("vgpuGate"));
}

describe("workspace packages", () => {
  const ROOT = path.join(SRC, "../../..");

  test("the site ships only the half of Curve that judges a trace; the scripts that drive a built page record with the rest", async () => {
    const violations: string[] = [];
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: SRC })) {
      const text = await Bun.file(path.join(SRC, file)).text();
      for (const { line, specifier } of importsOf(file, text)) {
        if (/^@react-playground\/curve(?!\/(?:analyze|trace)$)/.test(specifier)) violations.push(`src/${file}:${line} imports "${specifier}", which records a page from outside it; use it from apps/web/scripts, or judge a trace with its /analyze and /trace.`);
      }
    }
    report(violations);
  });

  test("code outside a package reaches it only through what its package.json exports", async () => {
    const violations: string[] = [];
    for (const root of ["apps/web/src", "apps/web/scripts", "apps/web/vite", "apps/api/src"]) {
      for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: path.join(ROOT, root) })) {
        const text = await Bun.file(path.join(ROOT, root, file)).text();
        for (const { line, specifier } of importsOf(file, text)) {
          const [, name, subpath] = /^@react-playground\/([^/]+)(\/.*)?$/.exec(specifier) ?? [];
          const manifest = name && Bun.file(path.join(ROOT, "packages", name, "package.json"));
          const exported = manifest && (await manifest.exists()) ? Object.keys(((await manifest.json()) as { exports?: object }).exports ?? { ".": 0 }) : null;
          if (/(^|\/)packages\//.test(specifier) || (exported && !exported.includes(`.${subpath ?? ""}`))) {
            violations.push(`${root}/${file}:${line} imports "${specifier}", which its package does not export; use an export, or add one deliberately.`);
          }
        }
      }
    }
    report(violations);
  });

  test("every check that check:built runs on a production build also runs in CI", async () => {
    const scripts = ((await Bun.file(path.join(ROOT, "apps/web/package.json")).json()) as { scripts: Record<string, string> }).scripts;
    type Job = { steps: { run?: string }[]; strategy?: { matrix?: { include?: { checks?: string; shard?: string }[] } } };
    const workflow = Bun.YAML.parse(await Bun.file(path.join(ROOT, ".github/workflows/ci.yml")).text()) as { jobs: Record<string, Job> };
    // A job may run its matrix's `checks` one by one as `check:$check`.
    const inCi = Object.values(workflow.jobs).flatMap(({ steps, strategy }) => steps.flatMap(({ run = "" }) => [
      ...[...run.matchAll(/\b(check:[\w-]+|smoke:local)\b/g)].map(match => match[1]!),
      ...(run.includes("check:$check") ? (strategy?.matrix?.include ?? []).flatMap(({ checks = "" }) => checks.split(/\s+/).filter(Boolean).map(name => `check:${name}`)) : []),
    ]));
    const built = [...scripts["check:built"]!.matchAll(/bun run ([\w:-]+)/g)].map(match => match[1]!);
    report(built.filter(name => !inCi.includes(name)).map(name => `check:built runs ${name}, but no CI step does; add one to .github/workflows/ci.yml.`));
    // A check split over jobs is whole only if each of its shares has one.
    const shards = Object.values(workflow.jobs).flatMap(({ strategy }) => strategy?.matrix?.include ?? []).filter(({ shard }) => shard);
    const shares = new Set<string>();
    report(shards.flatMap(({ checks, shard }) => {
      const key = `${checks} ${shard}`;
      if (shares.has(key)) return [`CI runs ${key} more than once.`];
      shares.add(key);
      const count = Number(shard!.split("/")[1]);
      return Array.from({ length: count }, (_, index) => `${index + 1}/${count}`)
        .filter(share => !shards.some(each => each.checks === checks && each.shard === share))
        .map(share => `CI runs share ${shard} of check:${checks} but not ${share}; add it to .github/workflows/ci.yml.`);
    }));
  });
});
