export const fmt = (v: number, d: number) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace("-", "−");
export const range = ([a, b]: [number, number], d: number) => (a === b ? fmt(a, d) : `${fmt(a, d)} to ${fmt(b, d)}`);
/** Where a value falls against a published range. */
export const miss = ([a, b]: [number, number], v: number, absolute = false) => {
  if (absolute) {
    const difference = v - Math.max(a, Math.min(b, v));
    return Math.abs(difference) < 0.0005 ? "in range" : `${difference > 0 ? "+" : ""}${fmt(difference, 3)} Cl`;
  }
  const off = Math.round(100 * (v < a ? v / a - 1 : v > b ? v / b - 1 : 0));
  return off ? `${off > 0 ? "+" : ""}${fmt(off, 0)}%` : "in range";
};
export const mm = (m: number) => (m * 1000 >= 10 ? Math.round(m * 1000) : Number((m * 1000).toFixed(1))) + " mm";
