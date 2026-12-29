import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { tyreLoads } from "./aeroPlatform";
import { measured } from "./bodyShapeData";
import { type Setup, airDensity, baseline, topSpeed } from "./car";
import { icon, signed } from "./Controls";
import styles from "./F1Aero.module.css";
import { type Platform, heaveSensitivity, settled } from "./loads";
import { pi } from "./maths";
import type { Mode } from "./views";

type Props = {
  mode: Mode;
  real: boolean;
  setup: Setup;
  platform: Platform;
  /** How far the wake climbs, in metres, or null where the tracer left the sampled air. */
  rise: number | null;
  /** The button that opened the notes, which takes focus back. */
  anchor: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
};

const share = ({ solution }: Platform) => (100 * solution.axles.balance).toFixed(1);

/** What each view models, what it leaves out, and the numbers behind the readings. */
export function PhysicsNotes({ mode, real, setup, platform, rise, anchor, onClose }: Props) {
  const notes = useRef<HTMLElement>(null);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const panel = notes.current!;
    panel.querySelector("button")?.focus();
    const events = new AbortController();
    document.addEventListener(
      "keydown",
      event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // Escape also leaves the page the model sits on.
        event.preventDefault();
        if (panel.contains(document.activeElement)) anchor.current?.focus();
        close();
      },
      { signal: events.signal, capture: true },
    );
    document.addEventListener(
      "pointerdown",
      event => {
        const target = event.target as Node;
        if (!panel.contains(target) && !anchor.current?.contains(target)) close();
      },
      { signal: events.signal },
    );
    return () => events.abort();
  }, [anchor]);
  const [[slow, fast]] = useState(() => [settled(baseline), settled({ ...baseline, speed: topSpeed })] as const);
  const result = platform.solution;
  const tyres = tyreLoads(result.axles, platform.plank);
  const sensitivity = mode === "Aero" ? heaveSensitivity(setup, platform) : null;
  return (
    <aside ref={notes} className={styles.notes} aria-label="About the physics">
      <div>
        <b>{mode === "Cockpit" ? "Cockpit · 2026" : mode === "Power unit" ? "Power unit · 2026" : "Aerodynamics · 2026"}</b>
        <button
          type="button"
          className={styles.tool}
          aria-label="Close"
          title="Close"
          onClick={() => {
            onClose();
            anchor.current?.focus();
          }}
        >
          {icon("M7 7l10 10M17 7 7 17")}
        </button>
      </div>
      {mode === "Cockpit" ? (
        <div>
          <p>
            Shapes, colours and labels follow photographs of this season's McLaren wheel. The display follows its
            published layout: the bar above the gear grows right as the motor spends energy and left as it charges.
          </p>
          <p>
            McLaren does not publish what each control does. B, N, PLS and the centre strategy dial are well
            established. ANTI, FORCE, C, X, the C and H dials and the thumb dials have the jobs that best fit the 2026
            rules.
          </p>
          <p>
            Silverstone’s 5.891 km lap follows the FIA circuit map. The flat track, scenery, racing line and corner speeds
            are approximations. Steering assist damps swings and keeps you within the runoff, where grass slows the car.
            The car uses this model's own drag and downforce, 400 kW from the engine and up to
            350 kW from the motor. Motor power fades above 290 km/h, or 337 km/h in overtake, which needs a car within
            a second ahead. The battery holds 4 MJ.
          </p>
          <p>
            W accelerates, S brakes and A and D steer. Use Q to shift down and E to shift up.
            The sound simulates six exhaust pulses every two crankshaft turns, with turbo whine and wind noise.
          </p>
          <p>
            Straight mode opens both wings and closes them when you brake. Its levers sit behind the rim, in the
            Paddles view. Click a dial to raise it. Shift-click, drag, scroll or use arrow keys to go either way.
          </p>
        </div>
      ) : mode === "Power unit" ? (
        <div>
          <p>
            Bodywork lifts the painted panels off the survival cell, halo, roll hoop, radiators and crash structures. Select a subsystem to inspect it in place. Cutaway reveals the near
            bank, motor windings and gear train. The engaged gear {real ? "is copper" : "glows orange"}. Pause to study a stroke.
          </p>
          <p>
            The car is rear-wheel drive. Half-shafts turn the rear hubs. The front hubs carry only steering and brakes. Axle cutaways remove the wheels. Adjust ride height to move the pushrods, rockers, dampers and front heave spring. The steel
            rear shafts and brake discs follow axle speed. Brake detail centres the inboard scoop. Orbit around the
            drum to inspect the rotor and caliper. The duct routing, structure and suspension hardpoints are estimated from photographs and the 2026 rules.
          </p>
          <p>
            The 90° V6 uses an 80 mm bore, 53 mm stroke, 120 mm rods and three shared journals. The cams run at half
            crank speed. Playback at 1% slows 9,600 rpm to 1.6 revolutions per second.
          </p>
          <p>
            {real ? "Orange" : "Warm-tinted"} high-voltage cables connect the pack and inverter to the MGU-K, which drives the
            crank’s nose from a recess ahead of the engine. The turbo is exhaust-driven. Its displayed speed is illustrative.
          </p>
          <p>
            The airbox splits in three. Its middle duct feeds the compressor and the outer two cool the finned core over the gearbox, which
            breathes out beside the tailpipe. Each sidepod holds a radiator leaning back over its duct.
          </p>
          <p>
            The rules fix the engine’s mounts, the gearbox’s shafts and final drive, the MGU-K’s place and the crash structures, and the model
            keeps to them. McLaren and Mercedes publish little else, so the packaging between them, battery modules, valve timing and ratios
            are engineering estimates. Axle speed assumes a
            locked clutch, straight-line motion and a 4.5:1 final drive. The airflow model uses closed bodywork.
          </p>
        </div>
      ) : (
        <div>
          <p>
            Front wing {(result.frontLoad / 1000).toFixed(2)} kN · Rear wing {(result.wingLoad / 1000).toFixed(2)}{" "}
            kN · Floor {(result.floorLoad / 1000).toFixed(2)} kN
          </p>
          <p>
            C<sub>L</sub>A {((result.down + result.frontLoad) / result.q).toFixed(2)} m² · C<sub>D</sub>A{" "}
            {((result.drag + result.frontDrag) / result.q).toFixed(2)} m², bodywork and suspension{" "}
            {(result.bodyDrag / result.q).toFixed(2)} m² of it · Dynamic pressure{" "}
            {(result.q / 1000).toFixed(2)} kPa
          </p>
          <p>
            Aero load on the front axle {(result.axles.front / 1000).toFixed(2)} kN · rear axle{" "}
            {(result.axles.rear / 1000).toFixed(2)} kN
            {platform.plank > 0 && (
              <>
                {" "}
                · aero share on the tyres after the plank {signed(tyres.front / 1000, 2)} ·{" "}
                {signed(tyres.rear / 1000, 2)} kN
              </>
            )}
          </p>
          <p>
            Loaded ride: throat {setup.ride} → {platform.ride.toFixed(1)} mm · front wing{" "}
            {platform.wing.toFixed(1)} mm · front axle {platform.front.toFixed(1)} mm · rear axle{" "}
            {platform.rear.toFixed(1)} mm · skid block {platform.skid.toFixed(1)} mm · rake{" "}
            {signed((Math.atan(platform.rake) * 180) / pi, 2)}° (rear high positive)
            {platform.plank > 0 && (
              <>
                {" "}
                · plank {(platform.plank / 1000).toFixed(2)} kN, friction{" "}
                {(platform.plankDrag / 1000).toFixed(2)} kN
              </>
            )}
          </p>
          {sensitivity && (
            <p>
              Raising the car 1 mm: downforce {signed(sensitivity.down, 0, "+")} N · balance{" "}
              {signed(sensitivity.balance, 2, "+")} points
            </p>
          )}
          <p>
            <b>Wake rise.</b>{" "}
            {rise === null ? (
              "The tracer did not reach the sampling plane."
            ) : (
              <>
                About {(rise * 100).toFixed(1)} cm at {setup.speed} km/h.
              </>
            )}{" "}
            A virtual tracer starts on the centreline at rear-wing height, 1 m behind the rear axle. This measures
            how far it climbs over the next metre in the mean flow. The extra decimal shows small changes between
            setups.
          </p>
          <p>
            <b>Volume.</b> A 301k-cell steady 3D potential solve follows the car mesh with mirror symmetry and slip
            walls. The grid is 70 × 17.5 × 70 mm. Thin gaps can close at this resolution. The near field excludes
            viscous separation. Loads still use the hybrid model.
          </p>
          <p>
            <b>Vortices.</b> Air spills round every free edge that carries load, from its high-pressure face to the low
            one, and winds up into a vortex. They form along the top edges and outer feet of the front endplates, off the endplate winglets,
            the flap roots when the flaps open, the bargeboards, floor edges, floor fences and diffuser walls, and
            the rear endplates. Smaller ones leave the halo’s blade, the camera, the blades on the airbox’s shoulders and the
            fins beside the rear brakes. Air leaving the cover’s louvres and cooling exits pushes the stream outwards, and rolls
            up a pair above and below. Each tyre adds a pair at the road and a pair off its shoulders. Strength is the
            change in load at the edge. Pick a dot to name its vortex. The number beside the name gives its strength in m²/s. The winglet load includes downwash from the front wing tip.
            Orange spins counterclockwise and blue clockwise, seen from behind. The arrow beside the name shows the
            turn from where you are looking. Cores widen along the edge that feeds them, then spread slowly
            downstream, drifting with the solved flow, each other and their reflections in the road. Streaks wind
            at the real swirl rate. Core sizes, the strength of the tyres, floor fences
            and those smaller parts, the splits between endplate edges and
            the share of floor leakage that rolls up are estimates. Breakdown and merging are not modelled.
          </p>
          <p>
            <b>Unsteady wake.</b> Full, Volume and Wake blend into a reduced model 0.75–1.02 m behind the rear axle.
            Eight offline lattice Boltzmann runs vary ride and both wings with moving road and rolling tyre
            boundaries. The fit uses the mean and three linear terms. Wake colours show axial speed relative to the
            incoming air. {real ? "Red includes" : "Slow air turns sand, and orange marks stalled or"} reversed flow. Grey traces show the approach.
            The tick marks free-stream speed. Where the coarse grid closes the wing slots, profile drag sets an
            estimated velocity deficit. A pressure projection balances the mean flow. A vortex pair sized from the
            wing load adds upwash. The tips roll inwards as the cores spread. The display fades at the sampled
            boundary, before full recovery. Volume colours show pressure, referenced downstream to the outer edge of
            each slice. The coarse 62.5 mm grid can seal the floor gap. Reynolds number is much lower than race
            conditions. A ninth run supplies a repeating 20-frame velocity and pressure history. Its amplitude
            follows the eight runs. Small eddies around the tyres and wingtips are synthetic. The solver cannot
            resolve race-scale turbulence.
          </p>
          <p>
            <b>Air speed.</b> Higher speed raises dynamic pressure with the square of speed. The path changes more
            subtly. At lower Reynolds numbers a thicker boundary layer restricts the wing slots, increases floor
            losses and shifts diffuser separation. Free wakes spread at a fixed rate. Wing and floor pressure
            include a low-Mach correction. Wall corrections use 240 km/h as a reference. Flow over the small flaps
            may still be laminar at low speeds, where the turbulent wall estimate is less reliable. The 3D potential
            field stays fixed for a given shape. Playback only changes animation time.
          </p>
          <p>
            <b>Wing.</b> Only the top front flap moves. Opening it alone matches the partial mode used on wet tracks. It rotates up to 18° about its leading hinge. The rear pair turns over together through an estimated 165°.
            The real car has two rear settings. In between, the slider shows the transition, blending the loads and flow from the two settings. A vortex panel model estimates circulation and finite-span induced drag. The endplates and the
            road hold the tip vortices off, which the model works out from the drawn outline. Its lift slope
            is within 12% of NASA’s tests on short wings near the ground (TN D-926). Slotted flaps keep 80% of their ideal turning, as measured.
            The bodywork sends air down onto the rear wing at about {Math.round((Math.atan(-measured.upwash.rear) * 180) / pi)}°, and the front wing’s wake turns part of that back up. Three
            sections per fixed diveplane contribute to the loads and guide flow on both faces. Footplate flow uses a
            variable-area channel and an estimated turn around the tyre. {!real && "The flap you last moved glows orange at its trailing edge, and so does its slider. "}Near-surface traces on both wings and the diffuser use Head’s
            turbulent boundary-layer model. They leave the surface at predicted separation. Wing separation affects
            the traces only.
          </p>
          <p>
            <b>Floor.</b> The plan, the 50 mm step beside the plank and the diffuser follow the reference volumes
            in the FIA’s 2026 technical regulations. The wheelbase, sidepod position, nose and halo were scaled from photos and drawings of the McLaren MCL40, to within a few percent. The bargeboards, sidepods and visible edges were matched by eye to the car as upgraded for the 2026 British and Azerbaijan Grands Prix, and the front wing to the one introduced at the São Paulo Grand Prix. Its section angles, cambers and slots are estimates. Teams do not publish their undersides, so the fences and the edge detail
            are estimates. Suction builds behind the leading edge, runs along the flat floor and recovers through
            the diffuser, which kicks up 0.53 m ahead of the rear axle. The channel model balances that recovery
            against friction and leakage at the open edges.
          </p>
          <p>
            <b>Platform.</b> The slider sets the static ride height, level front to rear. At speed each axle
            compresses under its own aero load, so the car heaves and pitches. The floor reads its clearance at
            the diffuser throat and the front wing at its own load centre. Each corner is an estimated 450 N/mm
            heave rate in series with a tyre rate taken from 7 mm static deflection under 800 kg. The rendered
            body takes all of the travel and the tyres keep their static shape. The skid block touches the road
            when the clearance there, 1.5 m ahead of the rear axle, falls to the plank’s 10 mm. The plank then carries the
            remaining load and adds friction drag, which is not included in the aerodynamic drag above. Balance is the front axle&apos;s share of downforce,
            taken from load centres and the pitching moment of drag about the rear contact patch. Heave
            sensitivity raises every clearance by 1 mm about the loaded attitude. Floor load peaks near 30 mm
            throat clearance and falls to about a third at skid-block contact. The default setup settles to about{" "}
            {slow.ride.toFixed(0)} mm at {baseline.speed} km/h and {fast.ride.toFixed(0)} mm at {topSpeed} km/h, past the peak, and the front
            axle&apos;s share goes from {share(slow)}% to {share(fast)}%.
          </p>
          <p>
            <b>Pressure.</b> {real ? "Amber" : "Orange"} marks pressure above ambient and blue marks suction. Lines join equal pressure.
            Point at any part to read it. The bodywork comes from a 3D potential solve around the whole car on an 18
            × 11 × 14 mm grid, run ahead of time, with closer grids of about 10 mm round the cockpit and airbox and round the sidepod inlet and bargeboard. The wings use their panel loads on every element, scaled
            to match the lift shown above. Suction past Cₚ −3 is compressed. The floor uses its channel model. Tyres and steep rear faces take an
            estimated base pressure, since ideal flow cannot separate. Parts in another part’s wake, such as the
            rear tyres, see less pressure on a real car.
          </p>
          <p>
            <b>Rear endplate.</b> The creases in its outer face are up to about a centimetre deep, too shallow for those grids, so a thin layer of
            cells bent to the face solves the air within 5 cm of it. Air speeds up over each crease and slows behind it. Like the ripple beside
            any wavy wall, this fades within a few centimetres. The rear wing’s load draws this air down the plate, and follows the setup. The slow
            air next to the face, by Head’s method, softens the crests a little. The same method says air may lift off behind the
            creases, over roughly a fifth of the plate, and that is not modelled. Nor are the wake of the tyre ahead, small
            vortices along the creases, or a change in downforce.
          </p>
          <p>
            <b>Particles.</b> Blue indicates suction, {real ? "green ambient and red" : "grey ambient and orange"} higher pressure. Particle
            spacing follows local speed in slow motion. Flow over the sidepods, past the cockpit and airbox and along the rear endplates is traced through the same 3D solve as the pressure. Wing slots follow the moving blade surfaces. Nose, floor-edge and cooling paths use
            estimated deflection and losses. The solve seals every inlet and cooling exit, so no air passes through them. The base flow is steady. Full follows each tyre’s paired vortices into
            the same mean wake, carrying particle travel time across the transition. Outside Wake, colour represents
            pressure. Wake strength and unsteady motion are estimates. Combined loads include both wings, the
            floor and tyres, and drag from the bodywork and suspension. Flaps are independently adjustable. The front solution includes a
            mirrored vortex system below the road and a spreading wake estimate at the sidepods.
          </p>
          <p>
            <b>Body drag.</b> The bodywork and suspension are measured from the drawn car: the skin the air rubs along,
            the steep faces it separates behind and the suspension’s frontal area. Typical coefficients turn those
            into drag, so a change of shape changes it. Lift from the bodywork and the drag of cooling air
            are not included. The 3D solve gives neither.
          </p>
          <p>
            Estimates for this geometry assume air density of {airDensity.toFixed(3)} kg/m³ and empirical floor losses
            and tyre drag. This is a reduced-order model without full-car CFD or team calibration.
          </p>
        </div>
      )}
    </aside>
  );
}
