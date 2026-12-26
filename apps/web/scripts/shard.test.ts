import { expect, test } from "bun:test";
import { shardOf, type Part } from "./shard.ts";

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
