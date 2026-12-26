import { parseArgs } from "node:util";

/** One browser session of a check that needs nothing from the others. */
export type Part = [name: string, run: () => Promise<void>];

/**
 * The parts this run takes. With no flag it takes them all; `--shard 2/3` takes every third part from the second,
 * so the shards of one check always cover it whole, whatever parts it gains. List slow parts apart, to share them out.
 */
export function shardOf(parts: Part[], argv = process.argv.slice(2)): Part[] {
  const { shard = "1/1" } = parseArgs({ args: argv, options: { shard: { type: "string" } }, strict: false }).values;
  const [, index, count] = (/^(\d+)\/(\d+)$/.exec(String(shard)) ?? []).map(Number);
  if (!index || !count || index > count) throw new Error(`--shard takes a share such as 2/3, not ${shard}.`);
  if (count > parts.length) throw new Error(`--shard ${shard} leaves shares with nothing to check: there are ${parts.length} parts.`);
  return parts.filter((_, n) => n % count === index - 1);
}

/** Runs this run's share of a check's parts, `lanes` at a time, and says how long each took, which tells you how to share them out. */
export async function runParts(parts: Part[], lanes = 1): Promise<void> {
  const waiting = shardOf(parts);
  const lane = async () => {
    for (let part = waiting.shift(); part; part = waiting.shift()) {
      const start = performance.now();
      await part[1]();
      console.log(`${part[0]}: ${((performance.now() - start) / 1000).toFixed(1)}s`);
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}
