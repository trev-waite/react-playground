import { expect, test } from "bun:test";
import { codeIn } from "./paste";

test("a code is found however it is written", () => {
  for (const text of [
    "248061", " 248061\n", "248 061", "248-061", "248\u00a0061", "248\u2013061", "248  061", "2 4 8 0 6 1", "2\t4\t8\t0\t6\t1", "2\n4\n8\n0\n6\n1",
    "Your 2FA code is 248061.", "G-248061 is your code", "248 061 is your code", "248061\n10 minutes left",
    "Your Example code is 248061.\n\n@example.com #248061",
    "您的验证码是248061，5分钟内有效。", "認証コードは248061です。", "인증번호는 248061입니다.", "รหัสคือ248061",
  ]) {
    expect(codeIn(text), JSON.stringify(text)).toBe("248061");
  }
});

test("other numbers are not taken for a code", () => {
  for (const text of [
    "", "2480", "4111 1111 1111 1234", "3782 822463 10005", "555-123-4567", "248061 or 590173",
    "PIN 1234 sent 10 2026", "Sent 2026-12", "a3f248061bc",
  ]) {
    expect(codeIn(text), JSON.stringify(text)).toBeUndefined();
  }
});
