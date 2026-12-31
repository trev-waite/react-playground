import { describe, expect, test } from "bun:test";
import { componentStyles } from "./styles";
import { cssRules, declarations, ruleFor, splitTopLevel, stripCssComments } from "@/lint/source";

const { css, timingOf, inlineProperties } = await componentStyles("tactile/MenuPill");

function revealProperties(selector: string): string[] {
  const [value] = declarations(ruleFor(css, selector).body, "--reveal-transition");
  return splitTopLevel(value ?? "").map(part => part.split(/\s+/)[0]!);
}

describe("MenuPill motion contract", () => {
  test("the word clip opens and closes on the pill's own duration and curve", () => {
    expect(timingOf(".root[data-open] .links", "clip-path")).toBe(timingOf(".root[data-open] .pill", "width"));
    expect(timingOf(".links", "clip-path")).toBe(timingOf(".pill", "width"));
  });

  test("open and close timing has one source, revealTiming.ts", async () => {
    const inline = await inlineProperties();
    for (const name of ["--open-duration", "--close-duration", "--open-ease", "--close-ease", "--pill-closed-width"]) {
      expect(stripCssComments(css)).not.toContain(`${name}:`);
      expect(inline.has(name), name).toBe(true);
    }
  });

  test("words fade in on their measured stagger and animate only compositor properties", () => {
    expect(revealProperties(".links > *")).toEqual(["opacity", "translate"]);
    expect(revealProperties(".root[data-open] .links > *")).toEqual(["opacity", "translate"]);
    expect(declarations(ruleFor(css, ".root[data-open] .links > *").body, "--reveal-transition")[0]).toContain(
      "var(--reveal-delay",
    );
  });

  test("a narrow screen or container opens the pill into two rows rather than crushing one, and grows it with the clip", () => {
    const [screen, container] = ["@media (max-width: 48rem)", "@container (max-width: 40rem)"].map(query => {
      const [, after] = stripCssComments(css).split(`${query} {`);
      return after?.slice(0, after.indexOf("\n}")) ?? "";
    });
    expect(container).toBe(screen!);
    expect(declarations(ruleFor(screen!, ".links").body, "flex-wrap")).toEqual(["wrap"]);
    expect(declarations(ruleFor(screen!, ".divider:first-of-type").body, "flex-basis")).toEqual(["100%"]);
    expect(timingOf(".root[data-open] .pill", "height")).toBe(timingOf(".root[data-open] .pill", "width"));
    expect(timingOf(".pill", "height")).toBe(timingOf(".pill", "width"));
  });

  test("reduced motion stops the pill, the clip and every word", () => {
    const reduced = cssRules(css).filter(rule => declarations(rule.body, "transition").includes("none"));
    const selectors = reduced.flatMap(rule => rule.selector.split(",").map(part => part.trim()));
    for (const selector of [".pill", ".links", ".links > *", ".item", ".trigger"]) expect(selectors).toContain(selector);
  });
});
