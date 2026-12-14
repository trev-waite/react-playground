import { expect, test } from "bun:test";
import { halftone } from "./halftone";
import { freeThrows } from "./hoops";
import { Mesh } from "./mesh";
import { pilot } from "./pilot";
import { actionClock } from "./scene";
import { survey } from "./survey";
import { worlds } from "./worlds";

test("each selector identifies one scene and each shortcut addresses a real interaction", () => {
  const names = new Set<string>();
  for (const { name, action, bodies, camera, art, interior } of worlds) {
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
        expect(bodies?.[entry.body]?.pilot?.airspace).toBeDefined();
        expect(entry.landing).toBeWithin(0, 1);
      }
    }
    if (interior) {
      const [min, max] = interior.bounds;
      expect(min.every((n, i) => n < max[i]!)).toBe(true);
      for (const point of interior.views) expect(point.focal).toBeGreaterThan(0);
    }
    if (!art) continue;
    expect(art.fragment).toMatch(/vec3\s+background\s*\(\s*vec2\s+\w+\s*\)/);
    expect(art.fragment).toMatch(/vec4\s+surface\s*\(\s*vec3\s+\w+\s*,\s*int\s+\w+\s*\)/);
    expect(art.post).toMatch(/vec3\s+finish\s*\(\s*vec2\s+\w+\s*,\s*vec3\s+\w+\s*\)/);
    if (art.prepass) expect(art.fragment).not.toMatch(/\bdiscard\b/);
    if (art.reflection) expect(art.fragment).toMatch(/texture\s*\(\s*reflected\s*,/);
  }
});

test("skiff steering and boost stay clear of the outpost, rejoin the orbit and land", () => {
  const craft = survey.bodies![0]!;
  const spec = craft.pilot!;
  if (!spec.airspace) throw new Error("Missing flight envelope");
  const path = pilot(craft, 0, 0);
  let peak = 0;
  for (let i = 0; i < 1500; i++) {
    const flying = i < 1100;
    path.advance(1 / 60, flying ? Math.sin(i * 0.013) : 0, flying ? (i < 400 ? 1 : -1) : 0, false, flying);
    const [x, y, z] = path.eye;
    peak = Math.max(peak, path.instruments.kmh);
    expect(Math.hypot(x!, z!)).toBeLessThanOrEqual(spec.airspace.radius + 0.001);
    expect(y! - spec.height + 0.001).toBeGreaterThanOrEqual(spec.airspace.minimum(x!, z!));
    expect(y! - spec.height).toBeLessThanOrEqual(spec.airspace.ceiling + 0.001);
  }
  expect(peak).toBeGreaterThan(spec.cruise * 7.2 * 1.5);
  const [x, y, z] = path.eye;
  const expected = spec.airspace.orbit(spec.phaseAt(x!, z!));
  expect(Math.hypot(expected.x - x!, expected.z - z!, expected.altitude + spec.height - y!)).toBeLessThan(0.001);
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
