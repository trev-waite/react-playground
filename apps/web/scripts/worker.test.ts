import { expect, test } from "bun:test";
import worker from "../worker";

test("the fallback preserves the 404 page and security headers while replacing the asset cache rule", async () => {
  const request = new Request("https://studio.example.com/assets/missing-AbCd1234.js");
  const page = new Response("Nothing at this address", {
    status: 404,
    headers: { "Cache-Control": "public, max-age=31536000, immutable", "Content-Security-Policy": "default-src 'self'" },
  });
  const response = await worker.fetch(request, {
    ASSETS: {
      async fetch(input) {
        expect(input).toBe(request);
        return page;
      },
    },
  });
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Content-Security-Policy")).toBe("default-src 'self'");
  expect(await response.text()).toBe("Nothing at this address");
});
