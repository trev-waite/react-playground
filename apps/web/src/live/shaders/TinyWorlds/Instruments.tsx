import { useLayoutEffect, useRef } from "react";
import type { Cockpit } from "./hover";
import styles from "./TinyWorlds.module.css";

const polar = (r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return [r * Math.sin(a), -42 - r * Math.cos(a)].join(" ");
};
const arc = `M${polar(70, -111)}A70 70 0 1 1 ${polar(70, 111)}`;
const marks = Array.from({ length: 41 }, (_, i) => {
  const angle = -111 + i * 5.55;
  return `M${polar(i % 5 ? 61 : 56, angle)}L${polar(65, angle)}`;
}).join("");
function time(seconds: number) {
  const tenths = Math.floor(10 * seconds);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
}
const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function write(node: SVGTextElement | null, text: string) {
  if (node && node.textContent !== text) node.textContent = text;
}

export function Instruments({ driver }: { driver: Exclude<Cockpit, { kind: "car" }> }) {
  const flying = driver.kind !== "bike";
  const velocity = useRef<SVGTextElement>(null);
  const bar = useRef<SVGPathElement>(null);
  const value = useRef<SVGTextElement>(null);
  const label = useRef<SVGTextElement>(null);
  const location = useRef<SVGCircleElement>(null);
  const horizon = useRef<SVGGElement>(null);
  const compass = useRef<SVGGElement>(null);
  const heading = useRef<SVGTextElement>(null);

  useLayoutEffect(
    () =>
      driver.observe(() => {
        const data = driver.instruments;
        const kmh = Math.round(data.kmh);
        if (velocity.current?.textContent !== String(kmh)) {
          write(velocity.current, String(kmh));
          bar.current?.setAttribute("stroke-dashoffset", String(200 - Math.min(200, kmh)));
        }
        if (driver.kind !== "bike") {
          write(value.current, String(Math.round(data.metres)));
          const degrees = Math.round(data.heading) % 360;
          write(heading.current, String(degrees).padStart(3, "0") + "°");
          compass.current?.setAttribute("transform", `translate(${-degrees * 2},0)`);
          horizon.current?.setAttribute(
            "transform",
            `rotate(${(data.bank * 180) / Math.PI}) translate(0 ${data.pitch * 23})`,
          );
        } else {
          const { lap, elapsed, x, z } = driver.instruments;
          write(label.current, `LAP ${String(lap).padStart(2, "0")}`);
          write(value.current, time(elapsed));
          location.current?.setAttribute("cx", x.toFixed(2));
          location.current?.setAttribute("cy", z.toFixed(2));
        }
      }),
    [driver, flying],
  );

  return (
    <>
      {flying && (
        <svg
          className={styles.compass}
          viewBox="-110 0 220 46"
          fill="currentColor"
          color={driver.color}
          textAnchor="middle"
          aria-hidden="true"
        >
          <g ref={compass}>
            {Array.from({ length: 11 }, (_, i) => (
              <g key={i} transform={`translate(${(i - 1) * 90} 0)`}>
                <text y="11" fontSize="11" fontWeight="650">
                  {directions[(i + 7) % 8]}
                </text>
                <path
                  stroke="currentColor"
                  d="M0 15v8M10 15v3M20 15v3M30 15v5M40 15v3M50 15v3M60 15v5M70 15v3M80 15v3"
                />
              </g>
            ))}
          </g>
          <path d="M0 21l4 5h-8Z" />
          <text ref={heading} y="41" fontSize="14" fontWeight="600" fill="#eeffff" />
        </svg>
      )}
      <svg
        className={styles.dash}
        viewBox="-250 -136 500 136"
        color={driver.color}
        fill="currentColor"
        textAnchor="middle"
        aria-hidden="true"
      >
        <g fill="none">
          <path d={arc} stroke="#203440" strokeWidth="4" />
          <path
            ref={bar}
            d={arc}
            stroke="currentColor"
            strokeWidth="4"
            pathLength="200"
            strokeDasharray="200"
            strokeLinecap="round"
          />
          <path d={marks} stroke="currentColor" opacity=".78" strokeWidth="1.35" />
          <path d="M-47 -16l12 9h70l12-9" stroke="currentColor" strokeOpacity=".5" />
        </g>
        <text
          ref={velocity}
          y="-37"
          fill="#f1ffff"
          fontSize="48"
          fontWeight="630"
          letterSpacing="-2"
          transform="translate(-5 0) skewX(-6)"
        />
        <text y="-18" fontSize="12" letterSpacing="2" fontWeight="600">
          KM/H
        </text>
        <g transform="translate(-115 -28)" fill="none" stroke="currentColor">
          {flying ? (
            <g>
              <circle r="21" strokeWidth="1" opacity=".52" />
              <g ref={horizon}>
                <path d="M-17 0H-6 M6 0H17" strokeWidth="1.9" />
                <path d="M-12 6H-5 M5 6H12 M-9 12H-5 M5 12H9" opacity=".56" />
              </g>
              <path stroke="#fff" strokeWidth="2" d="M-7 -2L0 3 7-2" />
            </g>
          ) : (
            <>
              <rect
                x="-19"
                y="-19"
                width="38"
                height="38"
                rx="4.5"
                strokeOpacity=".65"
                strokeWidth={driver.index ? 1.9 : 1}
              />
              <rect
                x="-16"
                y="-16"
                width="32"
                height="32"
                rx="3.5"
                strokeOpacity=".65"
                strokeWidth={driver.index ? 1 : 1.9}
              />
              <circle ref={location} r="4.4" fill="currentColor" stroke="#06111c" strokeWidth="1.4" />
            </>
          )}
        </g>
        <g transform="translate(115 -32)">
          <text ref={label} fontSize="12.5" letterSpacing="1.2" fontWeight="620">
            {flying ? "ALT M" : null}
          </text>
          <text ref={value} y="19" fontSize={flying ? 21 : 17} fontWeight="550" fill="#ecfaff" />
        </g>
      </svg>
    </>
  );
}
