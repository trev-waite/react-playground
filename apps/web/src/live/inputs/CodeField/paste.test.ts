import { expect, test } from "bun:test";
import { codeIn } from "./paste";

test("a code is found however it is written", () => {
  for (const text of ["248061", "248 061", "248-061", "2 4 8 0 6 1", "Your 2FA code is 248061.", "248061 is your code"]) {
    expect(codeIn(text)).toBe("248061");
  }
});

test("other numbers are not taken for a code", () => {
  for (const text of ["", "2480", "4111 1111 1111 1234", "3782 822463 10005", "555-123-4567", "248061 or 590173"]) {
    expect(codeIn(text)).toBeUndefined();
  }
});
