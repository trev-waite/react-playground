import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Fetch, type Outcome, report, smoke } from "./checks";

const ORIGIN = "https://studio.example.com";
const LOCAL = "http://127.0.0.1:8787";
const SECURITY = { "content-security-policy": "default-src 'self'" };
const APP = (siteUrl: string, title = "Trev’s Studio") =>
  `<!doctype html><title>${title}</title><meta property="og:url" content="${siteUrl}/" /><div id="root"></div><script type="module" src="/assets/index-AbCd1234.js"></script>`;
const SWITCH = "Controls · Trev’s Studio";

let dist = "";

beforeAll(async () => {
  dist = await mkdtemp(path.join(tmpdir(), "smoke-"));
  await mkdir(path.join(dist, "controls"));
  await writeFile(path.join(dist, "index.html"), APP(ORIGIN));
  await writeFile(path.join(dist, "controls/Switch.html"), APP(ORIGIN, SWITCH));
});

afterAll(() => rm(dist, { recursive: true, force: true }));

/** A Worker that serves the Live build the way production does. */
function site(siteUrl = ORIGIN): (url: URL) => Response {
  return url => {
    if (url.pathname === "/" || url.pathname === "/controls/Switch") {
      const title = url.pathname === "/" ? undefined : SWITCH;
      return new Response(APP(siteUrl, title), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate", ...SECURITY },
      });
    }
    if (url.pathname === "/sitemap.xml") {
      return new Response(`<urlset><url><loc>${siteUrl}/</loc></url></urlset>`, { headers: { "content-type": "application/xml" } });
    }
    if (url.pathname === "/assets/index-AbCd1234.js") {
      return new Response("", {
        headers: { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable", ...SECURITY },
      });
    }
    if (url.pathname === "/og.png") return new Response("", { headers: { "content-type": "image/png" } });
    return new Response("Nothing at this address", {
      status: 404,
      headers: { "content-type": "text/html", "cache-control": "no-store", ...SECURITY },
    });
  };
}

function fake(handle: (url: URL) => Response): { fetch: Fetch; requests: string[] } {
  const requests: string[] = [];
  return {
    requests,
    fetch: async url => {
      requests.push(url);
      return handle(new URL(url));
    },
  };
}

async function run(handle: (url: URL) => Response, options: { siteUrl?: string } = {}) {
  const { fetch, requests } = fake(handle);
  const outcomes = await smoke({ origin: LOCAL, siteUrl: options.siteUrl ?? ORIGIN, dist, fetch });
  return { outcomes, requests, statuses: Object.fromEntries(outcomes.map(outcome => [outcome.name, outcome.status])) };
}

function quietly<T>(work: () => T): T {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    return work();
  } finally {
    log.mockRestore();
  }
}

describe("smoke checks", () => {
  test("a healthy site passes every check", async () => {
    const { outcomes } = await run(site());
    expect(outcomes.filter(outcome => outcome.status !== "ok")).toEqual([]);
  });

  test("a broken page fails the run", async () => {
    const forbidden = (url: URL) => (url.pathname === "/" ? new Response("Forbidden", { status: 403 }) : site()(url));
    const { outcomes } = await run(forbidden);
    expect(outcomes[0]).toEqual({
      name: "home page serves the Live app with its security headers",
      status: "fail",
      reason: "status 403",
    });
    expect(quietly(() => report(outcomes))).toBe(1);
  });

  test("every script the build names is requested", async () => {
    const brokenScripts = (url: URL) =>
      url.pathname.startsWith("/assets/index-") ? new Response("", { status: 500 }) : site()(url);
    const { statuses } = await run(brokenScripts);
    expect(statuses["hashed assets load and are cached as immutable"]).toBe("fail");
  });

  test("a cacheable 404 on direct navigation fails even when script requests are protected", async () => {
    const serve = site();
    const outcomes = await smoke({
      origin: LOCAL,
      siteUrl: ORIGIN,
      dist,
      fetch: async (url, init) => {
        const response = serve(new URL(url));
        if (new Headers(init.headers).get("Sec-Fetch-Mode") === "navigate" && response.status === 404) {
          response.headers.set("cache-control", "public, max-age=31536000, immutable");
        }
        return response;
      },
    });
    expect(outcomes.filter(result => result.status === "fail").map(result => result.reason)).toEqual(["navigate 404 is cacheable"]);
  });

  test("og:url must name the site the build was made for, wherever it is served", async () => {
    const served = await run(site(ORIGIN));
    expect(served.statuses["home page serves the Live app with its security headers"]).toBe("ok");
    expect(served.requests.every(url => url.startsWith(LOCAL))).toBe(true);

    const wrongBuild = await run(site(LOCAL));
    expect(wrongBuild.outcomes[0]?.status).toBe("fail");
    expect(wrongBuild.outcomes[0]?.reason).toBe(`og:url is not ${ORIGIN}/`);
  });
});

describe("report", () => {
  test("prints a line per check and fails on any failure", () => {
    const outcomes: Outcome[] = [
      { name: "a", status: "ok" },
      { name: "b", status: "fail", reason: "status 404" },
    ];
    const log = spyOn(console, "log").mockImplementation(() => {});
    expect(report(outcomes)).toBe(1);
    expect(log.mock.calls.map(call => call[0])).toEqual(["ok    a", "fail  b: status 404"]);
    log.mockRestore();
  });
});
