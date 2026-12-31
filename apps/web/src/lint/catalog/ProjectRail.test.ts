import { describe, expect, test } from "bun:test";
import { componentStyles } from "./styles";
import { cssRules, declarations, ruleFor, transitionedProperties } from "@/lint/source";

const { css } = await componentStyles("navigation/ProjectRail");

describe("ProjectRail title rendering", () => {
  test("title letters pop in without a blur and leave no filter behind once they land", () => {
    const keyframes = css.slice(css.indexOf("@keyframes character-in"));
    expect(cssRules(keyframes).some(rule => declarations(rule.body, "filter").length > 0)).toBe(false);
    expect(declarations(ruleFor(css, ".title[data-reveal] .character").body, "animation")[0]).toMatch(/\bbackwards$/);
    expect(declarations(ruleFor(css, ".item[data-selected] .header").body, "filter")).toEqual([]);
  });
});

describe("ProjectRail pill corners", () => {
  test("the dash, the pill, and the open card share one radius, which never animates", () => {
    expect(declarations(ruleFor(css, ".rail").body, "--open-radius")).toEqual(["calc(var(--toggle-size) / 2)"]);
    expect(declarations(ruleFor(css, ".morph").body, "border-radius")).toEqual(["var(--open-radius)"]);
    for (const selector of [".item[data-selected] .morph", ".item[data-open] .morph"]) {
      expect(declarations(ruleFor(css, selector).body, "border-radius")).toEqual([]);
    }
    expect(cssRules(css).some(rule => transitionedProperties(rule).includes("border-radius"))).toBe(false);
  });
});

describe("ProjectRail switching", () => {
  test("the pill is a full touch target", () => {
    expect(declarations(ruleFor(css, ".rail").body, "--toggle-size")).toEqual(["44px"]);
  });

  test("title letters animate without a compositing layer each, which cost Safari frames on every switch", () => {
    const keyframes = css.slice(css.indexOf("@keyframes character-in"));
    for (const property of ["transform", "opacity", "translate", "scale"]) {
      expect(cssRules(keyframes).some(rule => declarations(rule.body, property).length > 0)).toBe(false);
    }
  });

  test("a long title finishes revealing in a fixed time", () => {
    expect(declarations(ruleFor(css, ".title[data-reveal] .character").body, "animation-delay")[0]).toMatch(/min\(/);
  });
});
