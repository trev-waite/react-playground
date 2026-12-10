import { realpath } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

/** The parts of a package.json this tool reads. */
export type Manifest = {
  name?: string;
  main?: string;
  module?: string;
  types?: string;
  bin?: string | Record<string, string>;
  exports?: unknown;
  scripts?: Record<string, unknown>;
  workspaces?: string[] | { packages?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  unused?: { entries?: unknown; ignore?: unknown };
};

/**
 * A package in the repo: its folder relative to the root ("" for the root), its manifest, how TypeScript resolves its
 * imports, and the packages its own tsconfig `extends`.
 */
export type Workspace = { dir: string; manifest: Manifest; options: ts.CompilerOptions; configPackages: string[] };

/** The repo as this tool sees it: its packages, deepest first, and every file git tracks or would track. */
export type Repo = { root: string; workspaces: Workspace[]; files: string[]; entries: string[]; ignore: string[] };

export const CODE = /\.[cm]?[jt]sx?$/;

const DEFAULT_OPTIONS: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowJs: true,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
};

export async function loadRepo(given: string): Promise<Repo> {
  // Resolved module paths are real paths, so the root must be one too.
  const root = await realpath(given);
  const listed = (await Bun.$`git ls-files -z --cached --others --exclude-standard`.cwd(root).quiet().text()).split("\0").filter(Boolean);
  const present = await Promise.all(listed.map(file => Bun.file(path.join(root, file)).exists()));
  const files = [...new Set(listed.filter((_, n) => present[n]))].sort();
  const rootManifest = await readManifest(root, "");
  const globs = workspaceGlobs(rootManifest).map(glob => new Bun.Glob(glob));
  const dirs = files.filter(file => file.endsWith("/package.json")).map(file => path.dirname(file)).filter(dir => globs.some(glob => glob.match(dir)));
  const rootConfig = tsconfig(root, "");
  // A package without its own tsconfig resolves the way the root's does, aliases included.
  const workspaces = await Promise.all(
    ["", ...dirs].map(async dir => {
      const config = tsconfig(root, dir);
      return { dir, manifest: dir ? await readManifest(root, dir) : rootManifest, options: (config ?? rootConfig)?.options ?? DEFAULT_OPTIONS, configPackages: config?.packages ?? [] };
    }),
  );
  return {
    root,
    workspaces: workspaces.toSorted((a, b) => b.dir.length - a.dir.length),
    files,
    entries: globList(rootManifest.unused?.entries, "unused.entries"),
    ignore: globList(rootManifest.unused?.ignore, "unused.ignore"),
  };
}

/** The package a file belongs to: the deepest one whose folder holds it. */
export function ownerOf(repo: Repo, file: string): Workspace {
  return repo.workspaces.find(workspace => !workspace.dir || file.startsWith(`${workspace.dir}/`))!;
}

/** Every dependency a manifest lists, in any field. */
export function listed(manifest: Manifest): Set<string> {
  return new Set([manifest.dependencies, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies].flatMap(field => Object.keys(field ?? {})));
}

async function readManifest(root: string, dir: string): Promise<Manifest> {
  return Bun.file(path.join(root, dir, "package.json")).json();
}

function workspaceGlobs(manifest: Manifest): string[] {
  return Array.isArray(manifest.workspaces) ? manifest.workspaces : (manifest.workspaces?.packages ?? []);
}

/** A folder's tsconfig: its compiler options, and the packages it `extends`, which it needs installed. */
function tsconfig(root: string, dir: string): { options: ts.CompilerOptions; packages: string[] } | undefined {
  const config = path.join(root, dir, "tsconfig.json");
  if (!ts.sys.fileExists(config)) return undefined;
  const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => {
    throw new Error(`${config}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
  } });
  const extended: unknown = (parsed!.raw as { extends?: unknown }).extends;
  const packages = (Array.isArray(extended) ? extended : [extended]).filter((target): target is string => typeof target === "string" && !/^[./]/.test(target));
  return { options: { ...DEFAULT_OPTIONS, ...parsed!.options }, packages };
}

function globList(value: unknown, key: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(glob => typeof glob === "string")) throw new Error(`unused: "${key}" in package.json must be a list of globs.`);
  return value;
}
