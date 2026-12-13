# Adding a Tiny World

The component lives in [TinyWorlds](../apps/web/src/live/shaders/TinyWorlds). Each entry in [worlds.ts](../apps/web/src/live/shaders/TinyWorlds/worlds.ts) implements [Diorama](../apps/web/src/live/shaders/TinyWorlds/scene.ts). Use a unique, short name for the scene picker. To try a model in isolation, pass it to `<TinyWorlds scenes={[beacon]} />`.

## A first model

Create a module beside `worlds.ts`. Units are shared across the camera, geometry and animation. Y points up. A box starts at its bottom face and is centered on X and Z. Angles are radians.

```ts
import type { Diorama } from "./scene";

export const beacon: Diorama = {
  name: "Beacon",
  camera: { yaw: -0.6, tilt: 0.46, centerY: 3, centerDepth: 0, focus: 0, frame: [28, 22] },
  build(m) {
    m.box(0, -1, 0, 14, 1, 14, 0x405658);
    m.box(0, 0, 0, 3, 7, 3, 0xf4ede1);
    m.box(0, 7, 0, 4, 0.4, 4, 0xbc4728);
  },
  animate(m, seconds) {
    m.oval(0, 8, 0, 0.6, 0.6, 0.6, Math.sin(seconds * 3) > 0 ? 0xffc853 : 0xa95b22);
  },
};
```

## Choosing a rendering path

- Put fixed geometry in `build`. The renderer uploads it once per cache entry and keeps the two most recently used models. Use a seeded generator for repeatable placement.
- For motion without deformation, use `bodies`. Each body supplies local geometry and a time-dependent pose. [Survey](../apps/web/src/live/shaders/TinyWorlds/survey.ts) rotates its dish this way.
- Use `animate` for changing geometry and `trails` for additive light. The engine clears and reuses a scratch mesh for each pass. Animation time pauses offscreen and respects reduced motion.
- The shared tilt-shift lens uses `camera.focus` for the overview and centers the sharp band on zoom. A custom `art` object defines its own GLSL background and surface. Its `finish(vec2 uv, vec3 color)` receives the image after the lens pass. [Solstice](../apps/web/src/live/shaders/TinyWorlds/solstice.ts) shows how to add transparent glazing and planar reflections. Set `m.material` before drawing each group. For a mirror, use material 2 on the surface at Y = 0. Sample `reflected` with screen coordinates divided by `resolution`. Only static opaque geometry above the plane goes into this texture.
- The camera, pointer capture, keyboard controls, frame scheduling, GPU resource lifecycle and context recovery belong to the shared component. Keep them out of individual scenes.

## Adding an interaction

Add an optional `action` to a world. Its `target` is an XYZ point in model space. The engine projects that point and the hit radius into the current view. An optional `backdrop(progress)` returns a second hit circle for moving sky features such as Solstice’s sun. Both the projected target and the labeled button trigger the same action.

Use progress from 0 to 1 in `animate`, a rigid body’s `pose`, or `trails`. Set `duration` in seconds. A one-shot action returns to zero when complete, so match the first and last poses. Supply `reverseLabel` for a reversible transition. With reduced motion, a tap shows a still pose or switches to the other endpoint. The fragment shader can also read the `action` uniform for lighting changes. Using it invalidates the cached static image while progress changes.

## First-person vehicles

In Meridian, tap a vehicle or press 1, 2 or 3 while the model has focus. Drag or use the arrow keys or WASD. Hold Shift or the Boost button for extra thrust. Escape or Overview returns to the model.

Steer across the full road with either bike, or bank and climb in the airspace around the tower. After you let go, the pilot turns toward the local route and eases back into the loop. Switching to Overview or a different vehicle keeps that motion running. Each pilot maps position back to loop time with `phaseAt`. The model, its tap target and its light trails all sample the same motion history.

The pilot reports speed from displacement at two metres per model unit. Each bike starts a lap at the point where you took control. The aircraft uses the camera basis for its compass. Instruments subscribe to the active pilot’s updates on the existing render loop.

The cockpit mesh describes one half of the dashboard. The renderer mirrors it in a second instance and keeps it in a separate buffer until you change cockpit designs. Its instrument face uses 100 SVG units per model unit. Keep the viewing scale in `cockpit` aligned with the view box in `Instruments`.

## Interior views

[Solstice](../apps/web/src/live/shaders/TinyWorlds/solstice.ts) defines an optional `interior`. Set `bounds` to the minimum and maximum corners of the entrance volume. Add one or more named views. Each specifies an eye position, a point to look toward and a focal length multiplier. The hit test follows the projected volume as the model turns. The button gives keyboard users the same access.

The room uses the existing geometry, depth buffer, reflections, lighting and action progress. In a custom background shader, use the normalized `worldPos` ray for the landscape when `riding` is true. Drag or use arrows to look around, tap for the next view, and press Escape to restore the previous orbit and zoom. Reduced motion skips the camera push.

Use `shadowAtRest` on a rigid body that pivots on a fixed mount. Its opening pose is baked into the two shadow maps when the world loads. Set `art.blendAnimation` to blend moving surfaces such as steam. Draw opaque geometry before the transparent surfaces.

## Regenerating the carved details

Run `blender -b --factory-startup --python apps/web/scripts/carvings.py` from the repository root. The script evaluates the sculpted cloud, bent plywood seat and tufted upholstery, lofted habitat and subway shells, carved maple leaf, and the vehicle and cockpit surfaces, triangulates them and writes indexed 16-bit data into `carvings.ts`. The browser expands these shapes into the same mesh as the procedural geometry. No Blender installation or asset fetch is needed at runtime.

Run `bun test apps/web/src/live/shaders/TinyWorlds` for geometry and camera checks. Inspect the opening angle, a steep reverse orbit and a close-up at phone and desktop widths. Run `bun run check` and `bun run check:built` before shipping.
