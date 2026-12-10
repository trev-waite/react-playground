import { builtinModules } from "node:module";
import path from "node:path";
import ts from "typescript";
import { scan, type Names, type Scan } from "./scan.ts";
import { CODE, listed, loadRepo, ownerOf, type Manifest, type Repo, type Workspace } from "./workspace.ts";

/** Something nothing uses, or something used that is not declared. Paths are relative to the repo root; lines count from 1. */
export type Finding =
  /** A code file no entry point reaches. */
  | { kind: "file"; file: string }
  /** A name a module exports that no other module imports. Entry points' exports are their public face and never count. */
  | { kind: "export"; file: string; line: number; name: string }
  /** A package a manifest lists that nothing in its package imports, runs as a command, or needs as a peer or a type. */
  | { kind: "dependency"; file: string; name: string; field: "dependencies" | "devDependencies" }
  /** An import of a package that neither its own manifest nor the root one lists. */
  | { kind: "unlisted"; file: string; line: number; name: string }
  /** A relative or rooted import, or a glob, that names no file. */
  | { kind: "unresolved"; file: string; line: number; specifier: string };

/** Everything that keeps code alive, then everything left over, for the git repo at `root`. */
export async function findUnused(root: string): Promise<Finding[]> {
  const repo = await loadRepo(root);
  const fileSet = new Set(repo.files);
  const ignored = repo.ignore.map(glob => new Bun.Glob(glob));
  const isIgnored = (file: string) => ignored.some(glob => glob.match(file));
  const { entries, tokens } = await entryPoints(repo, fileSet);

  const scans = new Map<string, Scan>();
  const used = new Map<string, Set<string> | "all">();
  const packagesUsed = new Map<Workspace, Map<string, { file: string; line: number }>>();
  const findings: Finding[] = [];
  const resolver = new Resolver(repo, fileSet);
  const queue = [...entries];
  const reached = new Set(queue);
  const reach = (file: string, names: Names) => {
    const before = used.get(file) ?? new Set<string>();
    used.set(file, names === "all" || before === "all" ? "all" : new Set([...before, ...names]));
    if (!reached.has(file)) {
      reached.add(file);
      queue.push(file);
    }
  };

  while (queue.length) {
    const file = queue.pop()!;
    if (!CODE.test(file)) continue;
    const scanned = scan(file, await Bun.file(path.join(root, file)).text());
    scans.set(file, scanned);
    const owner = ownerOf(repo, file);
    for (const { specifier, names, line } of scanned.uses) {
      const target = resolver.resolve(file, owner, specifier);
      if (target.file) reach(target.file, names);
      if (target.packageName) {
        const seen = packagesUsed.get(owner) ?? new Map();
        if (!seen.has(target.packageName)) seen.set(target.packageName, { file, line });
        packagesUsed.set(owner, seen);
      }
      if (target.missing) findings.push({ kind: "unresolved", file, line, specifier });
    }
    for (const { patterns, names, line } of scanned.globs) {
      const matched = matchGlobs(repo, file, owner, patterns);
      if (!matched.length) findings.push({ kind: "unresolved", file, line, specifier: patterns.join(", ") });
      for (const target of matched) reach(target, names);
    }
  }

  for (const file of repo.files) {
    if (CODE.test(file) && !reached.has(file) && !isIgnored(file)) findings.push({ kind: "file", file });
  }
  for (const [file, scanned] of scans) {
    const taken = used.get(file);
    if (entries.has(file) || isIgnored(file) || taken === "all") continue;
    const reported = new Set<string>();
    for (const { name, line } of scanned.exports) {
      if (taken?.has(name) || reported.has(name)) continue;
      reported.add(name);
      findings.push({ kind: "export", file, line, name });
    }
  }
  const rootWorkspace = repo.workspaces.find(workspace => !workspace.dir)!;
  for (const workspace of repo.workspaces) {
    const imported = packagesUsed.get(workspace) ?? new Map<string, { file: string; line: number }>();
    const allowed = new Set([...listed(workspace.manifest), ...listed(rootWorkspace.manifest), workspace.manifest.name]);
    for (const [name, { file, line }] of imported) if (!allowed.has(name)) findings.push({ kind: "unlisted", file, line, name });
    const needed = await neededPackages(repo, workspace, new Set(imported.keys()), workspace.dir ? tokens.get(workspace)! : new Set([...tokens.values()].flatMap(set => [...set])));
    const manifestFile = path.join(workspace.dir, "package.json");
    for (const field of ["dependencies", "devDependencies"] as const) {
      for (const name of Object.keys(workspace.manifest[field] ?? {})) if (!needed.has(name)) findings.push({ kind: "dependency", file: manifestFile, name, field });
    }
  }
  return findings.toSorted(byPlace);
}

function byPlace(a: Finding, b: Finding): number {
  const line = (finding: Finding) => ("line" in finding ? finding.line : 0);
  return a.file.localeCompare(b.file) || line(a) - line(b) || a.kind.localeCompare(b.kind);
}

/**
 * The files something outside the code starts from: what a manifest exports or
 * runs, tests, tool configs, type declarations, HTML script tags, CI commands,
 * and the root manifest's `unused.entries`. Also returns each package's command
 * words, from which the binaries it runs are read.
 */
async function entryPoints(repo: Repo, fileSet: Set<string>): Promise<{ entries: Set<string>; tokens: Map<Workspace, Set<string>> }> {
  const entries = new Set<string>();
  const tokens = new Map<Workspace, Set<string>>();
  const add = (file: string) => fileSet.has(file) && entries.add(file);
  const workflows = await Promise.all(repo.files.filter(file => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)).map(file => Bun.file(path.join(repo.root, file)).text()));
  const ciWords = workflows.flatMap(words);

  for (const workspace of repo.workspaces) {
    const inside = (file: string) => path.join(workspace.dir, file);
    const { manifest } = workspace;
    for (const target of [manifest.main, manifest.module, manifest.types, ...binTargets(manifest.bin), ...leaves(manifest.exports)]) {
      if (!target) continue;
      const pattern = new Bun.Glob(inside(target));
      for (const file of target.includes("*") ? repo.files.filter(file => pattern.match(file)) : [inside(target)]) add(file);
    }
    const scriptWords = Object.values(manifest.scripts ?? {}).flatMap(words);
    tokens.set(workspace, new Set([...scriptWords, ...ciWords]));
    for (const word of [...scriptWords, ...ciWords]) add(inside(word));
  }
  for (const file of repo.files) {
    const owner = ownerOf(repo, file);
    const local = owner.dir ? file.slice(owner.dir.length + 1) : file;
    if (/(^|\/)[^/]+[._](test|spec)\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file) || /^[^/]+\.config\.[cm]?[jt]s$/.test(local)) add(file);
    if (file.endsWith(".html")) {
      const html = await Bun.file(path.join(repo.root, file)).text();
      for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)) {
        if (/^[a-z]+:|^\/\//i.test(src!)) continue;
        for (const candidate of src!.startsWith("/") ? [path.join(owner.dir, src!), path.join(owner.dir, "public", src!)] : [path.join(path.dirname(file), src!)]) add(candidate);
      }
    }
  }
  const configured = repo.entries.map(glob => new Bun.Glob(glob));
  for (const file of repo.files) if (configured.some(glob => glob.match(file))) add(file);
  return { entries, tokens };
}

/** The words of a shell command or a workflow, split where a path or a command name cannot continue. */
function words(command: string): string[] {
  return command.split(/[\s;&|()<>"'`=,]+/).filter(Boolean).map(word => word.replace(/^\.\//, ""));
}

function binTargets(bin: Manifest["bin"]): string[] {
  return typeof bin === "string" ? [bin] : Object.values(bin ?? {});
}

function leaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(leaves) : [];
}

function matchGlobs(repo: Repo, from: string, owner: Workspace, patterns: string[]): string[] {
  const absolute = (pattern: string) => (pattern.startsWith("/") ? path.join(owner.dir, pattern) : path.join(path.dirname(from), pattern));
  const include = patterns.filter(pattern => !pattern.startsWith("!")).map(pattern => new Bun.Glob(absolute(pattern)));
  const exclude = patterns.filter(pattern => pattern.startsWith("!")).map(pattern => new Bun.Glob(absolute(pattern.slice(1))));
  return repo.files.filter(file => include.some(glob => glob.match(file)) && !exclude.some(glob => glob.match(file)));
}

/** Where a specifier leads: a file in the repo, a package by name, both (a workspace package), or nowhere it should. */
type Target = { file?: string; packageName?: string; missing?: boolean };

class Resolver {
  private readonly caches = new Map<Workspace, ts.ModuleResolutionCache>();
  constructor(
    private readonly repo: Repo,
    private readonly fileSet: Set<string>,
  ) {}

  resolve(from: string, owner: Workspace, specifier: string): Target {
    const bare = specifier.replace(/[?#].*$/, "");
    if (isBuiltin(bare)) return {};
    const resolved = ts.resolveModuleName(bare, path.join(this.repo.root, from), owner.options, ts.sys, this.cacheFor(owner)).resolvedModule;
    const real = resolved && path.relative(this.repo.root, ts.sys.realpath?.(resolved.resolvedFileName) ?? resolved.resolvedFileName);
    const file = real && !real.startsWith("..") && !real.includes("node_modules/") ? real : this.onDisk(from, owner, bare);
    const relative = bare.startsWith(".") || bare.startsWith("/");
    if (relative) return file ? { file } : { missing: true };
    const aliased = Object.keys(owner.options.paths ?? {}).some(pattern => matchesAlias(pattern, bare));
    if (aliased) return file ? { file } : { missing: true };
    return { file, packageName: packageOf(bare) };
  }

  /** A file TypeScript does not resolve, such as a stylesheet or JSON, by its path or by the package's path aliases. */
  private onDisk(from: string, owner: Workspace, specifier: string): string | undefined {
    const candidates = specifier.startsWith(".") ? [path.join(path.dirname(from), specifier)] : specifier.startsWith("/") ? [path.join(owner.dir, specifier), path.join(owner.dir, "public", specifier)] : [];
    const base = owner.options.pathsBasePath ?? owner.options.baseUrl;
    for (const [pattern, targets] of Object.entries(owner.options.paths ?? {})) {
      if (base === undefined || !matchesAlias(pattern, specifier)) continue;
      const [prefix, suffix = ""] = pattern.split("*");
      const star = specifier.slice(prefix!.length, specifier.length - suffix.length);
      for (const target of targets) candidates.push(path.relative(this.repo.root, path.resolve(String(base), target.replace("*", star))));
    }
    return candidates.find(candidate => this.fileSet.has(candidate));
  }

  private cacheFor(owner: Workspace): ts.ModuleResolutionCache {
    let cache = this.caches.get(owner);
    if (!cache) {
      cache = ts.createModuleResolutionCache(path.join(this.repo.root, owner.dir), name => name, owner.options);
      this.caches.set(owner, cache);
    }
    return cache;
  }
}

function matchesAlias(pattern: string, specifier: string): boolean {
  const [prefix, suffix = ""] = pattern.split("*");
  return pattern.includes("*") ? specifier.startsWith(prefix!) && specifier.endsWith(suffix) && specifier.length >= prefix!.length + suffix.length : specifier === pattern;
}

function isBuiltin(specifier: string): boolean {
  return specifier.startsWith("node:") || specifier === "bun" || specifier.startsWith("bun:") || builtinModules.includes(specifier.split("/")[0]!);
}

/**
 * The dependencies a package needs: those its code imports, those its tsconfig
 * names under `types`, those whose binaries its scripts or CI run, the `@types`
 * package of each of these, and the peers each of these asks for.
 */
async function neededPackages(repo: Repo, workspace: Workspace, imported: Set<string>, commandWords: Set<string>): Promise<Set<string>> {
  const deps = Object.keys({ ...workspace.manifest.dependencies, ...workspace.manifest.devDependencies });
  const installed = new Map(await Promise.all(deps.map(async name => [name, await installedManifest(repo, workspace, name)] as const)));
  const needed = new Set(imported);
  const types = workspace.options.types;
  for (const name of types ?? []) {
    needed.add(packageOf(name));
    needed.add(typesPackage(name));
  }
  for (const name of deps) {
    if (types === undefined && name.startsWith("@types/")) needed.add(name);
    if (binNames(name, installed.get(name) ?? {}).some(bin => commandWords.has(bin))) needed.add(name);
  }
  for (let size = -1; size !== needed.size; ) {
    size = needed.size;
    for (const name of needed) {
      needed.add(typesPackage(name));
      for (const peer of Object.keys(installed.get(name)?.peerDependencies ?? {})) needed.add(peer);
    }
  }
  return needed;
}

function binNames(name: string, manifest: Manifest): string[] {
  return typeof manifest.bin === "string" ? [name.replace(/^@[^/]+\//, "")] : Object.keys(manifest.bin ?? {});
}

function packageOf(specifier: string): string {
  return specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

/** `react` → `@types/react`; `@babel/core` → `@types/babel__core`. */
function typesPackage(name: string): string {
  return name.startsWith("@types/") ? name : `@types/${packageOf(name).replace(/^@([^/]+)\//, "$1__")}`;
}

async function installedManifest(repo: Repo, workspace: Workspace, name: string): Promise<Manifest | undefined> {
  for (const dir of [workspace.dir, ""]) {
    const file = Bun.file(path.join(repo.root, dir, "node_modules", name, "package.json"));
    if (await file.exists()) return file.json();
  }
  return undefined;
}
