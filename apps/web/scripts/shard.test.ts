import { expect, test } from "bun:test";
import { estimates, shardOf, soakCommand, type Part } from "./shard.ts";

const parts = Array.from({ length: 7 }, (_, index): Part => [`part ${index}`, async () => {}]);

test("the shards of a check take each of its parts once, and a run without one takes them all", () => {
  const shards = [1, 2, 3].map(share => shardOf(parts, ["--all", "--shard", `${share}/3`]));
  expect(shards.map(shard => shard.length)).toEqual([3, 2, 2]);
  expect(shards.flat().toSorted()).toEqual(parts.toSorted());
  expect(shardOf(parts, ["--all"])).toEqual(parts);
});

test("a shard that would check nothing is refused, not passed", () => {
  for (const shard of ["0/3", "4/3", "8/8", "2", "a/b"]) expect(() => shardOf(parts, ["--shard", shard])).toThrow(`--shard`);
});

test("the longest parts go first, and unfamiliar parts get the suite median", () => {
  const timings = estimates([
    { "phone/part 1": 10, "routes/part 1": 100, "phone/part 0": 2 },
    { "phone/part 1": 500, "phone/part 0": 4 },
    { "phone/part 1": 9, "phone/part 2": 0 },
  ], "phone");
  expect(timings).toEqual({ "part 1": 10, "part 0": 3 });
  const shares = [1, 2, 3].map(i => shardOf(parts, ["--shard", `${i}/3`], timings));
  expect(shares.map(share => share.map(([name]) => name))).toEqual([
    ["part 1", "part 6"],
    ["part 2", "part 4", "part 0"],
    ["part 3", "part 5"],
  ]);
  expect(shardOf(parts, [], timings)).toEqual(parts);
  expect(() => shardOf([...parts, parts[0]!], [])).toThrow("unique");
});

test("the printed soak restores CI weights in a fresh shell, including apostrophes", () => {
  const history = [{ "phone/F1 Aero's cockpit": 7, "routes/paths": 3 }, { "phone/F1 Aero's cockpit": 9 }];
  const command = soakCommand("check:phone", ["--shard", "2/4"], JSON.stringify(history));
  const shell = Bun.spawnSync(["sh", "-c", `bun() { echo "$BROWSER_TIMINGS"; echo "$*"; }; ${command}`]);
  const [sample, args] = shell.stdout.toString().trim().split("\n");
  expect(JSON.parse(sample!)).toEqual([{ "phone/F1 Aero's cockpit": 8 }]);
  expect(args).toBe("run check:soak --runs 40 check:phone --shard 2/4");
});
