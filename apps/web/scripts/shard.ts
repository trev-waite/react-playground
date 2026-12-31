import { parseArgs } from "node:util";

/** One browser session of a check that needs nothing from the others. */
export type Part = [name: string, run: () => Promise<void>];

type Timings = Record<string, number>;

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2;
}

/** One build supplies the same history to every shard and its diagnostic reruns. */
export function estimates(history: Timings[], suite: string): Timings {
  const samples = new Map<string, number[]>();
  for (const run of history) {
    for (const [key, seconds] of Object.entries(run)) {
      if (!key.startsWith(suite + "/") || !Number.isFinite(seconds) || seconds <= 0) continue;
      const name = key.slice(suite.length + 1);
      const values = samples.get(name) ?? [];
      values.push(seconds);
      samples.set(name, values);
    }
  }
  return Object.fromEntries([...samples].map(([name, values]) => [name, median(values)]));
}

/** A local soak must select exactly the same parts as CI, even without the build's history. */
export function soakCommand(check: string, args: string[], history?: string): string {
  const command = ["bun run check:soak --runs 40", check, ...args].join(" ");
  if (!history || !args.includes("--shard")) return command;
  const suite = check.slice("check:".length);
  const weights = estimates(JSON.parse(history), suite);
  const sample = Object.fromEntries(Object.entries(weights).map(([name, seconds]) => [suite + "/" + name, seconds]));
  const quoted = JSON.stringify([sample]).replaceAll("'", "\\u0027");
  return `BROWSER_TIMINGS='${quoted}' ${command}`;
}

export function shardOf(parts: Part[], argv = process.argv.slice(2), timings: Timings = {}): Part[] {
  const { shard = "1/1" } = parseArgs({ args: argv, options: { shard: { type: "string" } }, strict: false }).values;
  const [, index, count] = (/^(\d+)\/(\d+)$/.exec(String(shard)) ?? []).map(Number);
  if (!index || !count || index > count) throw new Error(`--shard takes a share such as 2/3, not ${shard}.`);
  if (count > parts.length) throw new Error(`--shard ${shard} leaves shares with nothing to check: there are ${parts.length} parts.`);
  if (new Set(parts.map(([name]) => name)).size !== parts.length) throw new Error("Browser parts need unique names within a suite.");
  if (count === 1) return [...parts];
  const known = Object.values(timings);
  if (!known.length) return parts.filter((_, n) => n % count === index - 1);

  const fallback = median(known);
  const weight = ([name]: Part) => Object.hasOwn(timings, name) ? timings[name]! : fallback;
  const shards = Array.from({ length: count }, () => ({ total: 0, parts: [] as Part[] }));
  for (const part of parts.toSorted((a, b) => weight(b) - weight(a))) {
    const next = shards.reduce((a, b) => a.total <= b.total ? a : b);
    next.parts.push(part);
    next.total += weight(part);
  }
  return shards[index - 1]!.parts;
}

/** Runs this run's share of a check's parts, `lanes` at a time, and says how long each took, which tells you how to share them out. */
export async function runParts(suite: string, parts: Part[], lanes = 1): Promise<void> {
  const history: Timings[] = JSON.parse(process.env.BROWSER_TIMINGS || "[]");
  const waiting = shardOf(parts, process.argv.slice(2), estimates(history, suite));
  const lane = async () => {
    for (let part = waiting.shift(); part; part = waiting.shift()) {
      const start = performance.now();
      await part[1]();
      const seconds = (performance.now() - start) / 1000;
      console.log(`${part[0]}: ${seconds.toFixed(1)}s`);
      if (process.env.GITHUB_ACTIONS) console.log("browser-part " + JSON.stringify({ [suite + "/" + part[0]]: seconds }));
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}
