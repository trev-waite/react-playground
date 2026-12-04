import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readLiveCards } from "../../vite/liveCards.ts";
import type { CardSize } from "../../src/lib/types.ts";
import {
  escapingImports,
  insertInOrder,
  isPrototype,
  packingIndex,
  parseTarget,
  prototypeFiles,
  SIZES,
  VERSION_COUNT,
  versionFolder,
  type Target,
} from "./prototype.ts";

const LIVE = path.join(import.meta.dir, "../../src/live");
const ORDER = path.join(LIVE, "order.ts");
const USAGE = `Usage:
  bun run --cwd apps/web prototype new <folder>/<Name> [--size small|wide|tall|large]
  bun run --cwd apps/web prototype pick <folder>/<Name> <1-${VERSION_COUNT}>`;

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

function sizeArg(args: string[]): CardSize {
  const at = args.indexOf("--size");
  const size = at < 0 ? "small" : args[at + 1];
  if (!SIZES.includes(size as CardSize)) throw new Error(`--size takes ${SIZES.join(", ")}.`);
  return size as CardSize;
}

async function create(target: Target, size: CardSize) {
  const dir = path.join(LIVE, target.slug);
  if (await exists(dir)) throw new Error(`live/${target.slug} already exists.`);
  if (await exists(path.join(LIVE, target.folder, "family.ts"))) {
    throw new Error(`live/${target.folder} is a family card, so a prototype there would join it. Pick a folder without a family.ts.`);
  }

  const cards = await readLiveCards(LIVE);
  const index = packingIndex(cards, { slug: target.slug, size });
  const after = index === null ? (cards.at(-1)?.slug ?? null) : index === 0 ? null : cards[index - 1]!.slug;

  for (const [file, text] of Object.entries(prototypeFiles(target.name, size))) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  await writeFile(ORDER, insertInOrder(await readFile(ORDER, "utf8"), target.slug, after));

  console.log(`Wrote live/${target.slug} with ${VERSION_COUNT} versions in ${Array.from({ length: VERSION_COUNT }, (_, i) => versionFolder(i + 1)).join(", ")}.`);
  console.log(
    index === null
      ? "No place in order.ts packs the grid with this size; it went last. Move it until `bun test src/live/order.test.ts` passes."
      : `Listed in order.ts after ${after ?? "nothing (first)"}, where the grid still packs.`,
  );
  console.log(`Open http://localhost:3000/${target.slug} and cycle the versions with the arrows.`);
}

async function pick(target: Target, version: number) {
  const dir = path.join(LIVE, target.slug);
  const main = path.join(dir, `${target.name}.tsx`);
  if (!(await exists(main)) || !isPrototype(await readFile(main, "utf8"))) {
    throw new Error(`live/${target.slug} is not a prototype card.`);
  }
  if (!Number.isInteger(version) || version < 1 || version > VERSION_COUNT) throw new Error(`Pick a version from 1 to ${VERSION_COUNT}.`);

  const picked = path.join(dir, versionFolder(version));
  const files = (await readdir(picked, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile());
  const climbing: string[] = [];
  for (const entry of files) {
    const file = path.join(entry.parentPath, entry.name);
    if (!/\.(tsx?|css)$/.test(file)) continue;
    for (const specifier of escapingImports(await readFile(file, "utf8"))) climbing.push(`${path.relative(dir, file)} imports ${specifier}`);
  }
  if (climbing.length) throw new Error(`A version must stand alone to move up:\n  ${climbing.join("\n  ")}`);

  const entries = await readdir(picked);
  for (const entry of entries) {
    if (entry !== `${target.name}.tsx` && (await exists(path.join(dir, entry)))) {
      throw new Error(`live/${target.slug}/${entry} already exists; the picked version would replace it.`);
    }
  }

  await rm(main);
  for (const entry of entries) await rename(path.join(picked, entry), path.join(dir, entry));
  for (let other = 1; other <= VERSION_COUNT; other++) await rm(path.join(dir, versionFolder(other)), { recursive: true, force: true });

  console.log(`live/${target.slug} is now version ${version}; the others are gone.`);
  console.log("Next: rewrite its description and surface in preview.tsx for this version, then run bun run check and bun run check:built.");
}

const [command, arg, ...rest] = process.argv.slice(2);
try {
  if (command === "new") await create(parseTarget(arg), sizeArg(rest));
  else if (command === "pick") await pick(parseTarget(arg), Number(rest[0]));
  else throw new Error(USAGE);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
