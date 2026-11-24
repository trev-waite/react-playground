import { expect, test } from "bun:test";
import { noticeAt } from "./notices";
import { hasDrawingMethods, tryDrawablePaint } from "./support";

test("requires both the canvas event and callable drawing methods", () => {
  const canvas = { onpaint: null, requestPaint() {} };
  const context = { drawElementImage() {} };
  expect(hasDrawingMethods(canvas, context)).toBe(true);
  expect(hasDrawingMethods({}, context)).toBe(false);
  expect(hasDrawingMethods({ requestPaint() {} }, context)).toBe(false);
  expect(hasDrawingMethods({ onpaint: null, requestPaint: null }, context)).toBe(false);
  expect(hasDrawingMethods(canvas, { drawElementImage: null })).toBe(false);
  expect(hasDrawingMethods(canvas, null)).toBe(false);
});

test("shows the one-time support notice only when the trial draw fails", () => {
  const working = tryDrawablePaint(() => {});
  const unsupported = tryDrawablePaint(() => {
    throw new DOMException("Requires content=drawable", "InvalidStateError");
  });
  expect(working).toBe(true);
  expect(unsupported).toBe(false);
  expect(noticeAt(0, null).showSupport).toBe(false);
  expect(noticeAt(0, working).title).toBe("Draft saved");
  expect(noticeAt(0, unsupported).showSupport).toBe(true);
  expect(noticeAt(1, unsupported).title).toBe("Draft saved");
  expect(noticeAt(5, unsupported).showSupport).toBe(false);
  expect(noticeAt(4, working).title).toBe("Draft saved");
  expect(() => tryDrawablePaint(() => { throw new TypeError("Unexpected"); })).toThrow(TypeError);
});
