import { describe, expect, test } from "bun:test";
import { codeIn } from "./paste";

describe("a code is found", () => {
  test.each([
    ["alone", ["248061", " 248061\n", "248 061", "248-061", "248\u00a0061", "248\u2013061", "248  061", "24 80 61"]],
    ["digit by digit", ["2 4 8 0 6 1", "2\t4\t8\t0\t6\t1", "2\n4\n8\n0\n6\n1", "Your code is 2 4 8 0 6 1."]],
    ["in a sentence", ["Your 2FA code is 248061.", "G-248061 is your code", "248 061 is your code"]],
    ["given twice", ["Your Example code is 248061.\n\n@example.com #248061", "248 061 (248061)"]],
    ["before a count", ["248061\n10 minutes left", "248061 10 minutes left", "248061 5 min", "248061 5min"]],
    ["beside other numbers", [
      "Ihr Code lautet 248061. Hilfe: 030/123 456 78", "Ihr Code lautet 248061.\nHotline (0176) 123 456 78 anrufen",
      "Mã OTP là 248061, giao dịch 500000đ", "Код 248061. Сумма 150000р", "Your code is 248061. Call +1 415 555 0132 for help.",
    ]],
    ["against text without spaces", ["您的验证码是248061，5分钟内有效。", "認証コードは248061です。", "인증번호는 248061입니다.", "รหัสคือ248061"]],
    ["between text without spaces and a count", ["인증번호 248061 3분 이내 입력", "인증번호 248061 180초 이내 입력", "验证码 248061 2026年12月23日前有效", "認証コード 248061 5分以内", "验证码 248061 5分钟内有效"]],
  ])("%s", (_, texts) => {
    for (const text of texts) expect(codeIn(text), JSON.stringify(text)).toBe("248061");
  });
});

describe("nothing is taken for a code", () => {
  test.each([
    ["in text without one", ["", "2480", "PIN 1234 sent 10 2026", "Sent 2026-12", "20261223"]],
    ["in a card's number", ["4111 1111 1111 1234", "4111111111111234", "3782 822463 10005"]],
    ["in a phone's number", ["555-123-4567", "+1 415 555 0132", "+44 7700 900123", "030 123 456", "044 668 18 00", "06 12 34 56 78"]],
    ["in a phone's number ending in a pair", [
      "(030) 123 456 78", "030/123 456 78", "0176/123 456 78", "+49 (30) 123 456 78", "123 456 78", "040-123 45", "Rufen Sie 030/123 456 78 an",
    ]],
    ["in a large number", ["12 345 678", "248 061 500", "1 2 3 4 5 6 7"]],
    ["in a reference", ["a3f248061bc", "K248061", "注文番号A248061", "Заказ А248061", "Ä248061", "500000đ", "123456-78", "Invoice 123456 78"]],
    ["between two codes", ["248061 or 590173", "248061 590173", "주문 590173번, 인증번호 248061 3분 이내 입력"]],
  ])("%s", (_, texts) => {
    for (const text of texts) expect(codeIn(text), JSON.stringify(text)).toBeUndefined();
  });
});
