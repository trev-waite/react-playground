import { describe, expect, test } from "bun:test";
import { cityClock, DAY, QUARTER, ribbon, snap } from "./time";

describe("Time Fold", () => {
  test("a quarter-hour moves every city through the same instant, including across midnight", () => {
    const instant = Date.parse("2026-12-11T14:45:00Z") + QUARTER;
    expect(cityClock("America/New_York")(instant)).toEqual({ date: "Fri, Dec 11", time: "10:00" });
    expect(cityClock("Asia/Tokyo")(instant)).toEqual({ date: "Sat, Dec 12", time: "00:00" });
    expect(cityClock("Asia/Kathmandu")(instant).time).toBe("20:45");
  });

  test("the hours between midnight and six contract and expand with the clocks", () => {
    const zone = "America/New_York";
    for (const [date, hours] of [["2026-03-08T05:00Z", 5], ["2026-11-01T04:00Z", 7]] as const) {
      const { labels } = ribbon(zone, Date.parse(date));
      const center = labels.findIndex(label => label.x === 1.5 * DAY);
      expect(labels[center]?.text).toBe("00");
      expect(labels[center + 1]).toEqual({ x: 1.5 * DAY + hours * 4, text: "06" });
    }
  });

  test("settling rounds to the closest quarter-hour within a day either way", () => {
    expect([-160, -2.8, 0.4, 0.6, 144].map(snap)).toEqual([-96, -3, 0, 1, 96]);
  });
});
