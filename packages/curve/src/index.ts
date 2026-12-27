export { analyze, type Finding } from "./analyze.ts";
export type { Check, FailReason, InconclusiveReason, Jump, Overshoot, Settle, Snap, Stall } from "./checks.ts";
export { pageScript, type InPageCurve } from "./page.ts";
export { installClock, record, type Page, type Time } from "./record.ts";
export { parseTrace, TraceError, type Frame, type Property, type Trace, type TraceData, type Track } from "./trace.ts";
