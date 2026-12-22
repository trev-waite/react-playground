import { cellWidth } from "./bodywork";
import { alloy, graphite, orange, satin, steel, titanium, weave } from "./materials";
import { along, mix, tau, type V } from "./maths";
import type { Mesher } from "./mesher";
import { suspensionPose } from "./suspension";

export function suspension(car: Mesher) {
  const { recordAxle, fairing, tube, lathe, ellipsoid, grid } = car;
  for (const front of [true, false])
    for (const s of [-1, 1]) {
      const mark = recordAxle(front, s);
      const { pivot, head, pin, anchor, tie, centre } = suspensionPose(front, s, 0);
      const [x, y, z] = pivot;
      const dx = front ? -0.28 : 0.245;
      car.ride = 1;
      if (!front && s === 1) {
        fairing(
          satin,
          [
            [0.079, 0.271, 0, 0.123, 0.119],
            [0.137, 0.278, 0, 0.117, 0.113],
            [0.206, 0.278, 0, 0.102, 0.098],
            [0.282, 0.273, 0, 0.088, 0.084],
            [0.326, 0.27, 0, 0.077, 0.074],
          ],
          1,
          0.44,
        );
        for (const side of [-1, 1]) {
          fairing(
            satin,
            [
              [-0.536, 0.236, 0.11, 0.045, 0.025],
              [-0.455, 0.256, 0.109, 0.097, 0.037],
              [-0.405, 0.254, 0.108, 0.106, 0.038],
              [-0.251, 0.265, 0.105, 0.089, 0.029],
              [-0.12, 0.288, 0.1, 0.07, 0.026],
            ],
            side,
            0.58,
          );
          tube(graphite, [-0.45, 0.316, 0.119 * side], [-0.143, 0.354, 0.084 * side], 0.016, 0.024);
        }
      }
      const bar: V = [x + dx, y, z];
      tube(titanium, pivot, bar, 0.012);
      for (const t of [0, 0.85, 1]) {
        const pt = along(pivot, bar, t);
        lathe(
          alloy,
          pt,
          0,
          [
            [-0.012, 0.014],
            [-0.012, 0.022],
            [0.012, 0.022],
            [0.012, 0.014],
          ],
          20,
        );
        const seat: V = front ? [pt[0], y - 0.012, s * (cellWidth(pt[0]) - 0.03)] : [pt[0], 0.282, s * 0.102];
        tube(graphite, pt, seat, 0.015, 0.023);
        ellipsoid(titanium, seat, front ? 0.019 : 0.023, front ? 0.019 : 0.024, front ? 0.012 : 0.023);
        if (!front) tube(graphite, seat, [pt[0], 0.26, 0], 0.024, 0.023);
      }
      for (const k of [-1, 1])
        tube(
          alloy,
          anchor,
          front
            ? [anchor[0] + k * 0.03, anchor[1] - 0.02, s * (cellWidth(anchor[0]) - 0.03)]
            : [anchor[0] + k * 0.04, 0.24, s * 0.093],
          0.012,
        );
      mark("mount");
      car.ride = 0;
      for (const end of [head, pin]) {
        tube(alloy, pivot, end, 0.019, 0.014, 12, 0.84);
        lathe(
          titanium,
          end,
          0,
          [
            [-0.017, 0.007],
            [-0.017, 0.014],
            [0.017, 0.014],
            [0.017, 0.007],
          ],
          16,
        );
        lathe(
          graphite,
          end,
          0,
          [
            [-0.019, 0.008],
            [0.019, 0.008],
            [0.019, 0],
          ],
          6,
        );
      }
      tube(titanium, pin, head, 0.008);
      if (front) {
        tube(alloy, pivot, tie, 0.017, 0.011, 12, 0.84);
        tube(titanium, [tie[0] - 0.012, tie[1], tie[2]], [tie[0] + 0.012, tie[1], tie[2]], 0.012);
      }
      mark("rocker");
      tube(weave, anchor, along(anchor, pin, 0.59), 0.022, 0.022, 20);
      for (const f of [0.03, 0.13, 0.52, 0.56])
        tube(titanium, along(anchor, pin, f), along(anchor, pin, f + 0.024), 0.023, 0.023, 20);

      ellipsoid(titanium, anchor, 0.018, 0.018, 0.018);
      mark("damper");
      tube(steel, along(anchor, pin, 0.32), pin, 0.008);
      mark("piston");
      if (front) {
        const [cx, cy] = centre,
          reach = Math.abs(tie[2]);
        tube(satin, centre, [cx, cy, s * 0.02], 0.0135, 0.0135, 20);
        tube(titanium, [cx, cy, s * 0.02], [cx, cy, s * 0.025], 0.02, 0.02, 20);
        mark("canister");
        tube(steel, centre, tie, 0.006);
        grid(
          orange,
          96,
          6,
          (u, v) => {
            const a = tau * 4 * u,
              r = 0.0165 + 0.0032 * Math.cos(tau * v);
            return [
              cx + r * Math.cos(a),
              cy + r * Math.sin(a),
              s * (mix(0.028, reach - 0.012, u) + 0.0032 * Math.sin(tau * v)),
            ];
          },
          true,
        );
        mark("spring");
      }
    }
}
