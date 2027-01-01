import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties } from "react";
import { useGpu } from "@/gpu";
import { visibleLoop, type FrameRequest } from "@/live/kit/visibleLoop";
import { createGooRenderer, type GooRenderer } from "./gpuGoo";
import {
  BASELINE,
  DROP_Y,
  FONT,
  FONT_SIZE,
  FOOT,
  GOO_BLUR,
  GOO_CUT,
  GOO_GAIN,
  HEIGHT,
  DROP_SIZE,
  BLUE,
  DRAIN_SOFTNESS,
  INK,
  blobPath,
  measureLines,
  SPILL_X,
  SPILL_Y,
  bridgePath,
  type GooFrame,
  type Lines,
} from "./scene";
import { BEAD_RADIUS, phases, poseAt, restingPose, ROUND, type Pose } from "./timeline";
import styles from "./GooeyText.module.css";

const DRAIN_STOPS = [1, 0.75, 0.25, 0] as const;

function drainColor(at: number): string {
  const set = at * at * (3 - 2 * at);
  return `rgb(${BLUE.map((blue, channel) => Math.round(blue + (INK[channel]! - blue) * set)).join(" ")})`;
}

const PINCH_SPREAD = 2.1;

const DEFAULT_WORDS = ["hello", "gooey", "flow"] as const;
const STILL_MS = 3200;
const DROP_STIFFNESS = 170;
const DROP_DAMPING = 8;
/** The drop's tail trails its motion on a looser spring, so it slops past when the drop stops or turns. */
const TAIL_STIFFNESS = 120;
const TAIL_DAMPING = 6;
const TAIL_MOST = 0.5;
/** How far the drop bobs as it travels, in the line's units. */
const BOB = 5;

function write(element: Element | undefined, name: string, value: string) {
  if (element && element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function svgPainter(svg: SVGSVGElement): (state: GooFrame) => void {
  const groups = Array.from(svg.querySelectorAll<SVGGElement>("[data-word]"));
  const slime = Array.from(svg.querySelectorAll<SVGGElement>("[data-slime]"));
  const inks = Array.from(svg.querySelectorAll<SVGDefsElement>("[data-inks]"));
  const drop = svg.querySelector<SVGPathElement>("[data-drop]") ?? undefined;
  return state => {
    const letters = groups[state.word]?.children;
    const bridges = slime[state.word]?.querySelectorAll("path");
    const beads = slime[state.word]?.querySelectorAll("circle");
    const drains = inks[state.word]?.children;
    state.letters.forEach((letter, i) => {
      const transform = `translate(${letter.x.toFixed(2)} ${letter.y.toFixed(2)}) scale(${letter.sx.toFixed(4)} ${letter.sy.toFixed(4)}) matrix(1 0 ${(-letter.lean).toFixed(4)} 1 ${(letter.lean * FOOT).toFixed(2)} 0) translate(${(-letter.center).toFixed(2)} ${-DROP_Y})`;
      write(letters?.[i], "transform", transform);
      const drain = drains?.[i];
      const front = letter.drain * (1 + DRAIN_SOFTNESS);
      const across = (u: number) => (letter.toward > 0 ? u : 1 - u).toFixed(3);
      write(drain, "x1", across(front - DRAIN_SOFTNESS));
      write(drain, "x2", across(front));
      write(bridges?.[i], "d", bridgePath(letter.bridge));
      write(beads?.[i], "cx", letter.bridge.beadX.toFixed(2));
      write(beads?.[i], "cy", letter.bridge.beadY.toFixed(2));
      write(beads?.[i], "r", letter.bridge.bead.toFixed(2));
    });
    write(drop, "transform", `translate(${state.drop.x.toFixed(2)} ${state.drop.y.toFixed(2)}) scale(${state.drop.sx.toFixed(4)} ${state.drop.sy.toFixed(4)})`);
    write(drop, "d", blobPath(state.drop.blob, DROP_SIZE));
  };
}

function startFlow(svg: SVGSVGElement, lines: Lines, paint: (state: GooFrame) => void): () => void {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const layers = Array.from(svg.querySelectorAll<SVGGElement>("[data-word], [data-slime]"));
  const cycles = lines.words.map(word => phases(word.letters.length).total);
  let wordIndex = 0;
  let elapsed = 0;
  let flowing = 0;
  let nextStillAt = 0;
  let lastDropX: number | null = null;
  let stretch = 0;
  let stretchVelocity = 0;
  let tail = 0;
  let tailVelocity = 0;
  let bob = 0;

  function show(index: number) {
    layers.forEach(layer => {
      const own = layer.dataset.word ?? layer.dataset.slime;
      write(layer, "visibility", Number(own) === index ? "visible" : "hidden");
    });
  }

  function play(index: number, ms: number, dt: number) {
    const before = lines.words[(index - 1 + lines.words.length) % lines.words.length]!;
    draw(index, poseAt(lines.words[index]!, before, FONT_SIZE, ms), dt);
  }

  function draw(index: number, pose: Pose, dt: number) {
    const word = lines.words[index]!;
    const velocity = lastDropX == null || dt <= 0 ? 0 : (pose.dropX - lastDropX) / dt;
    const speed = Math.abs(velocity);
    lastDropX = pose.dropX;
    if (dt <= 0) {
      stretch = pose.dropSquash;
      stretchVelocity = tail = tailVelocity = bob = 0;
    } else {
      const target = Math.min(0.42, speed * 0.5) + pose.dropSquash;
      const seconds = dt / 1000;
      stretchVelocity += (DROP_STIFFNESS * (target - stretch) - DROP_DAMPING * stretchVelocity) * seconds;
      stretch = Math.min(0.5, Math.max(-0.3, stretch + stretchVelocity * seconds));
      const trail = Math.max(-TAIL_MOST, Math.min(TAIL_MOST, -velocity * 1.1));
      tailVelocity += (TAIL_STIFFNESS * (trail - tail) - TAIL_DAMPING * tailVelocity) * seconds;
      tail = Math.max(-0.7, Math.min(0.7, tail + tailVelocity * seconds));
      bob += (Math.min(1, speed * 3) - bob) * (1 - Math.exp(-seconds * 7));
    }
    // Even at rest it is never quite round.
    const wobble = dt > 0 ? 0.075 : 0;
    const drop = {
      x: pose.dropX,
      y: DROP_Y + pose.dropSink + BOB * bob * Math.sin(flowing * 7),
      sx: (1 + stretch) * pose.dropScale,
      sy: pose.dropScale / (1 + stretch * 0.55),
      blob: {
        lobe: pose.dropBlob.lobe + tail,
        oval: pose.dropBlob.oval + wobble * Math.sin(flowing * 3.1),
        ripple: pose.dropBlob.ripple + wobble * 0.7 * Math.sin(flowing * 4.3 + 1),
      },
    };
    const letters = pose.letters.map((letter, i) => {
      const layout = word.letters[i]!;
      const center = layout.left + layout.width / 2;
      const x = center + letter.dx;
      const y = DROP_Y + letter.dy;
      const toward = pose.dropX >= x ? 1 : -1;
      const to = x + toward * layout.width * 0.15 * letter.scale;
      const { bridge } = letter;
      return {
        center,
        width: layout.width,
        sx: Math.max(0, letter.scale * letter.stretch),
        sy: Math.max(0, letter.scale / Math.sqrt(letter.stretch)),
        lean: letter.lean,
        x,
        y,
        drain: letter.drain,
        toward,
        bridge: {
          from: drop.x,
          fromY: drop.y,
          to,
          toY: y,
          start: bridge.drop * FONT_SIZE * pose.dropScale,
          end: bridge.letter * FONT_SIZE * letter.scale,
          waist: bridge.waist * FONT_SIZE,
          bead: bridge.bead * FONT_SIZE,
          beadX: drop.x + (to - drop.x) * bridge.beadAt,
          beadY: drop.y + (y - drop.y) * bridge.beadAt,
          beadAt: bridge.beadAt,
          pinch: bridge.pinch * FONT_SIZE,
          spread: (BEAD_RADIUS * PINCH_SPREAD * FONT_SIZE) / Math.max(1, Math.abs(to - drop.x)),
        },
      };
    });
    paint({ word: index, ripple: reducedMotion.matches ? null : flowing, letters, drop });
  }

  function advance(dt: number) {
    elapsed += dt;
    flowing += dt / 1000;
    while (elapsed >= cycles[wordIndex]!) {
      elapsed -= cycles[wordIndex]!;
      wordIndex = (wordIndex + 1) % lines.words.length;
      lastDropX = null;
      show(wordIndex);
    }
  }

  function tick(now: number, delta: number): FrameRequest {
    if (reducedMotion.matches) {
      if (now < nextStillAt) return nextStillAt - now;
      wordIndex = (wordIndex + 1) % lines.words.length;
      still();
      nextStillAt = now + STILL_MS;
      return STILL_MS;
    }
    const dt = Math.min(48, delta);
    advance(dt);
    play(wordIndex, elapsed, dt);
    return true;
  }

  const loop = visibleLoop(svg, tick, { onVisibleChange: visible => visible && wake() });

  function still() {
    show(wordIndex);
    lastDropX = null;
    draw(wordIndex, restingPose(lines.words[wordIndex]!, FONT_SIZE), 0);
  }

  function wake() {
    loop.sleep();
    if (!loop.visible) return;
    if (reducedMotion.matches) {
      still();
      nextStillAt = performance.now() + STILL_MS;
    } else {
      show(wordIndex);
    }
    loop.wake();
  }

  reducedMotion.addEventListener("change", wake);
  play(0, 0, 0);
  wake();

  return () => {
    loop.stop();
    reducedMotion.removeEventListener("change", wake);
  };
}

type GooeyTextProps = {
  words?: readonly string[];
};

export function GooeyText({ words = DEFAULT_WORDS }: GooeyTextProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GooRenderer | null>(null);
  const latestRef = useRef<GooFrame | null>(null);
  const paintSvgRef = useRef<((state: GooFrame) => void) | null>(null);
  const gpuShownRef = useRef(false);
  const filterId = `goo-${useId().replace(/[^\w-]/g, "")}`;
  const lines = measureLines(words);

  const { status } = useGpu(canvasRef, {
    label: `Gooey Text: ${words.join(" ")}`,
    start: async ({ gpu, surface, canvas }) => {
      const renderer = await createGooRenderer(gpu, surface, lines);
      const repaint = () => {
        if (latestRef.current) renderer.paint(latestRef.current);
      };
      const resize = new ResizeObserver(repaint);
      resize.observe(canvas);
      rendererRef.current = renderer;
      repaint();
      return () => {
        resize.disconnect();
        rendererRef.current = null;
        renderer.destroy();
      };
    },
  });

  useLayoutEffect(() => {
    gpuShownRef.current = status === "running";
    if (!gpuShownRef.current && latestRef.current) paintSvgRef.current?.(latestRef.current);
  }, [status]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const paintSvg = svgPainter(svg);
    paintSvgRef.current = paintSvg;
    return startFlow(svg, lines, state => {
      latestRef.current = state;
      rendererRef.current?.paint(state);
      if (!gpuShownRef.current) paintSvg(state);
    });
  }, [lines]);

  const spill: CSSProperties = {
    left: `${(-SPILL_X / lines.width) * 100}%`,
    top: `${(-SPILL_Y / HEIGHT) * 100}%`,
    width: `${((lines.width + SPILL_X * 2) / lines.width) * 100}%`,
    height: `${((HEIGHT + SPILL_Y * 2) / HEIGHT) * 100}%`,
  };
  const line: CSSProperties = { width: `min(${(lines.width / (lines.width + SPILL_X * 2)) * 100}%, 880px)` };

  return (
    <div className={styles.stage}>
      <div className={styles.line} style={line}>
        <canvas ref={canvasRef} className={styles.goo} style={spill} aria-hidden="true" />
        <svg
          ref={svgRef}
          className={styles.svg}
          viewBox={`0 0 ${lines.width} ${HEIGHT}`}
          role="img"
          aria-label={`Gooey text typing ${words.join(", ")}`}
        >
          <defs>
            <filter id={filterId} x="-5%" y="-25%" width="110%" height="150%" colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation={GOO_BLUR} result="blur" />
              <feColorMatrix in="blur" values={`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${GOO_GAIN} -${GOO_CUT}`} />
            </filter>
          </defs>
          {lines.words.map((word, index) => (
            <defs key={index} data-inks={index}>
              {word.letters.map((_, i) => (
                <linearGradient key={i} id={`${filterId}-ink-${index}-${i}`}>
                  {DRAIN_STOPS.map(at => (
                    <stop key={at} offset={1 - at} stopColor={drainColor(at)} />
                  ))}
                </linearGradient>
              ))}
            </defs>
          ))}
          <g filter={`url(#${filterId})`} display={status === "running" ? "none" : undefined}>
            {lines.words.map((word, index) => (
              <g key={index} data-slime={index} visibility={index === 0 ? "visible" : "hidden"} className={styles.slime}>
                {word.letters.map((_, i) => (
                  <path key={i} d="" />
                ))}
                {word.letters.map((_, i) => (
                  <circle key={i} r={0} />
                ))}
              </g>
            ))}
            {lines.words.map((word, index) => (
              <g key={index} data-word={index} visibility={index === 0 ? "visible" : "hidden"} style={{ font: FONT }}>
                {word.letters.map((letter, i) => (
                  <text key={i} x={letter.left} y={BASELINE} transform="scale(0)" fill={`url(#${filterId}-ink-${index}-${i})`}>
                    {letter.char}
                  </text>
                ))}
              </g>
            ))}
            <path data-drop="" d={blobPath(ROUND, DROP_SIZE)} className={styles.drop} />
          </g>
        </svg>
      </div>
    </div>
  );
}
