import { expect, test } from "bun:test";
import { aerodyne } from "./aerodyne";
import { halftone } from "./halftone";
import { freeThrows } from "./hoops";
import { Mesh } from "./mesh";
import { hover } from "./hover";
import { actionClock } from "./scene";
import { glider } from "./skiff";
import { survey } from "./survey";
import { openWorld, worlds as catalog } from "./worlds";

const worlds = await Promise.all(catalog.map(openWorld));

test("each picker name is the name of the world it loads", () => {
  expect(worlds.map(world => world.name)).toEqual(catalog.map(world => world.name));
});

test("each selector identifies one scene and each shortcut addresses a real interaction", () => {
  const names = new Set<string>();
  for (const { name, action, bodies, camera, art } of worlds) {
    expect(name).toMatch(/^\S.{0,10}\S$/);
    expect(names.has(name.toLowerCase())).toBe(false);
    names.add(name.toLowerCase());
    expect(camera.frame?.every(v => Number.isFinite(v) && v > 0) ?? true).toBe(true);
    if (action) {
      expect(action.duration).toBeGreaterThan(0);
      expect(action.radius).toBeGreaterThan(0);
      expect(action.target.every(Number.isFinite)).toBe(true);
      const entry = action.firstPerson;
      if (entry?.kind === "pilot") {
        expect(bodies?.[entry.body]?.pilot?.kind).toBe("skiff");
        expect(entry.landing).toBeWithin(0, 1);
      }
    }
    if (!art) continue;
    expect(art.sky ?? art.fragment).toMatch(/vec3\s+background\s*\(\s*vec2\s+\w+\s*\)/);
    expect(art.post).toMatch(/vec3\s+finish\s*\(\s*vec2\s+\w+\s*,\s*vec3\s+\w+\s*\)/);
    let reflects = false;
    for (const { fragment, families = [], mirrored = fragment } of [art, ...(art.closeup ? [art.closeup] : [])]) {
      for (const shader of [fragment, mirrored, ...families.map(family => family.fragment)]) {
        expect(shader).toMatch(/vec4\s+surface\s*\(\s*vec3\s+\w+\s*,\s*int\s+\w+\s*\)/);
        if (art.prepass) expect(shader).not.toMatch(/\bdiscard\b/);
        reflects ||= /texture(?:Lod)?\s*\(\s*reflected\s*,/.test(shader);
      }
      const claimed = families.flatMap(family => family.materials);
      expect(new Set(claimed).size).toBe(claimed.length);
    }
    if (art.reflection) expect(reflects).toBe(true);
  }
});

test("the skiff stays put without input, flies where it looks and stops when let go", () => {
  const craft = hover(glider.pilot, 0);
  const { start } = glider.pilot.airspace;
  const at = () => [...craft.eye];
  const opening = at();
  for (let i = 0; i < 600; i++) expect(craft.advance(1 / 60, false)).toBe(false);
  expect(at()).toEqual(opening);
  expect(craft.instruments.kmh).toBe(0);
  craft.aim(craft.target.yaw + 1, 0.3);
  while (craft.advance(1 / 60, false));
  expect(at()).toEqual(opening);
  for (let i = 0; i < 60; i++) craft.advance(1 / 60, false, 0, 1);
  const travel = at().map((n, i) => n - start[i]!);
  const distance = Math.hypot(...travel);
  expect(distance).toBeGreaterThan(3);
  for (let i = 0; i < 3; i++) expect(travel[i]! / distance).toBeCloseTo(craft.basis[6 + i]!, 4);
  let frames = 0;
  while (craft.advance(1 / 60, false)) frames++;
  expect(frames).toBeLessThan(150);
  const rest = at();
  for (let i = 0; i < 600; i++) craft.advance(1 / 60, false);
  expect(at()).toEqual(rest);
});

for (const [name, { pilot }] of Object.entries({ skiff: glider, taxi: aerodyne }))
  test(`a boosted ${name} stays clear of the ground below and inside its airspace`, () => {
    const craft = hover(pilot, 0);
    const { floor, radius, ceiling } = pilot.airspace;
    let peak = 0;
    for (let i = 0; i < 6000; i++) {
      craft.aim(i * 0.004, Math.sin(i * 0.0021) * 1.1);
      craft.advance(1 / 60, false, Math.sin(i * 0.013), 1, true);
      const [x, y, z] = craft.eye;
      peak = Math.max(peak, craft.instruments.kmh);
      expect(Math.hypot(x!, z!)).toBeLessThanOrEqual(radius + 0.001);
      expect(y! + 0.001).toBeGreaterThanOrEqual(floor(x!, z!));
      expect(y!).toBeLessThanOrEqual(ceiling + 0.001);
    }
    expect(peak).toBeGreaterThan(pilot.cruise * 7.2 * 1.5);
  });

test("a frame with no length leaves a skiff resting against its airspace where it is", () => {
  for (let turn = 0; turn < 60; turn++) {
    const craft = hover(glider.pilot, 0);
    craft.aim((turn * Math.PI) / 30, 0);
    for (let i = 0; i < 900; i++) craft.advance(1 / 60, false, 0, 1, true);
    craft.advance(0, false, 0, 1, true);
    craft.advance(1 / 60, false);
    expect(craft.eye.every(Number.isFinite)).toBe(true);
  }
});

test("leaving the skiff lands it on its pad", () => {
  const clock = actionClock(survey);
  clock.land(false);
  expect(clock.active).toBe(true);
  clock.advance(survey.action!.duration, false);
  expect(clock.value).toBe(0);
  clock.land(true);
  expect(clock.active).toBe(false);
});

for (const hz of [0, 30, 60, 144])
  test(`free throws resolve once per release at ${hz ? hz + " Hz" : "reduced motion"}`, () => {
    const game = freeThrows();
    const mesh = new Mesh(4800);
    const buffer = mesh.vertices().buffer;
    let time = 0;
    function shoot(x: number, y: number) {
      game.aim(x, y);
      for (let j = 0; j < 2; j++) {
        mesh.clear();
        halftone.animate!(mesh, time, 0, { activity: game });
        expect(mesh.vertices().every(Number.isFinite)).toBe(true);
        expect(mesh.vertices().buffer).toBe(buffer);
        game.release();
        game.advance(1 / (hz || 60), false);
      }
      game.aim(-1, -1);
      while (game.advance(1 / (hz || 60), !hz)) {
        time += 1 / hz;
        if (time > 16) throw new Error("Shot never settled");
      }
      return game.status();
    }
    expect(shoot(0, 0)).toBe("Short · 0 / 1");
    expect(shoot(0, 0.57)).toBe("Swish · 1 / 2");
    expect(shoot(0, 0.86)).toBe("Banked · 2 / 3");
    expect(shoot(1, 0.57)).toEndWith("2 / 4");
  });
