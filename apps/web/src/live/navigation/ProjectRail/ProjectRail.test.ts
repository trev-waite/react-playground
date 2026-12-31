import { describe, expect, test } from "bun:test";
import { lineInfluence } from "./ProjectRail";

describe("ProjectRail line influence", () => {
  test("only the active dash is raised when nothing is hovered", () => {
    expect([0, 1, 2].map(i => lineInfluence(i, 1, null))).toEqual([0, 1, 0]);
  });

  test("hover swells the hovered dash most and fades over three neighbors", () => {
    expect([0, 1, 2, 3, 4, 5].map(i => lineInfluence(i, 0, 3))).toEqual([1, 1, 2, 3, 2, 1]);
  });
});
