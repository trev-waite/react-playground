import path from "node:path";
import { Glob } from "bun";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

type SmokeOptions = {
  /** Where the requests go. */
  origin: string;
  /** The origin the build was made for, which its og:url names. */
  siteUrl: string;
  /** The build being served, for the scripts and component page to request. */
  dist: string;
  fetch?: Fetch;
};

export type Outcome = { name: string; status: "ok" | "fail"; reason?: string };

type Context = { origin: string; siteUrl: string; dist: string; get: (url: string, headers?: HeadersInit) => Promise<Response> };
type Check = { name: string; run: (context: Context) => Promise<void> };

const REQUEST_TIMEOUT_MS = 5_000;
const PROBES = ["/smoke-test-unknown-slug", "/.env", "/.git/config"];

const checks: Check[] = [
  {
    name: "home page serves the Live app with its security headers",
    async run({ origin, siteUrl, get }) {
      const response = await get(`${origin}/`);
      expect(response.status === 200, `status ${response.status}`);
      expect(isHtml(response), `content-type ${response.headers.get("content-type")}`);
      expect(response.headers.has("content-security-policy"), "no Content-Security-Policy header");
      expect(response.headers.get("cache-control")?.includes("max-age=0") === true, "HTML does not revalidate");
      const html = await response.text();
      expect(html.includes('<div id="root">'), "no #root element");
      expect(html.includes(`<meta property="og:url" content="${siteUrl}/"`), `og:url is not ${siteUrl}/`);
    },
  },
  {
    name: "hashed assets load and are cached as immutable",
    async run({ origin, dist, get }) {
      const html = await Bun.file(path.join(dist, "index.html")).text();
      const assets = new Set(html.match(/\/assets\/[A-Za-z0-9_-]+\.js/g));
      expect(assets.size > 0, "no /assets script in dist/index.html");
      for (const file of new Glob("assets/*").scanSync({ cwd: dist })) assets.add(`/${file}`);
      for (const asset of assets) {
        const response = await get(`${origin}${asset}`);
        expect(response.status === 200, `${asset} status ${response.status}`);
        const type = response.headers.get("content-type");
        const expected = asset.endsWith(".js") ? "javascript" : asset.endsWith(".css") ? "text/css" : "font/woff2";
        expect(type?.includes(expected) === true, `${asset} content-type ${type}`);
        expect(response.headers.get("cache-control") === "public, max-age=31536000, immutable", `${asset} has the wrong cache policy`);
        expect(response.headers.has("content-security-policy"), `${asset} has no Content-Security-Policy header`);
        await response.body?.cancel();
      }
    },
  },
  {
    name: "a component's path serves the app with that component's own title",
    async run({ origin, dist, get }) {
      const page = await componentPage(dist);
      expect(page !== null, "dist has no component page to request");
      const response = await get(`${origin}${page.path}`);
      expect(response.status === 200 && isHtml(response), `${page.path} status ${response.status}`);
      const html = await response.text();
      expect(html.includes('<div id="root">'), `${page.path} is not the app`);
      expect(html.includes(page.title), `${page.path} is not titled ${page.title}`);
    },
  },
  {
    name: "the sitemap lists the home page",
    async run({ origin, siteUrl, get }) {
      const response = await get(`${origin}/sitemap.xml`);
      expect(response.status === 200, `status ${response.status}`);
      expect((await response.text()).includes(`<loc>${siteUrl}/</loc>`), `no <loc> for ${siteUrl}/`);
    },
  },
  ...PROBES.map(
    (probe): Check => ({
      name: `${probe} gets the 404 page`,
      async run({ origin, get }) {
        const response = await get(`${origin}${probe}`);
        expect(response.status === 404, `status ${response.status}`);
        expect(response.headers.has("content-security-policy"), "no Content-Security-Policy header");
        expect((await response.text()).includes("Nothing at this address"), "not the 404 page");
      },
    }),
  ),
  {
    name: "a missing script is a 404 that browsers won't keep, never the app",
    async run({ origin, get }) {
      for (const mode of ["cors", "no-cors", "navigate"]) {
        const response = await get(`${origin}/assets/smoke-missing-AbCd1234.js`, { "Sec-Fetch-Mode": mode });
        expect(response.status === 404, `${mode} status ${response.status}`);
        expect(response.headers.get("cache-control") === "no-store", `${mode} 404 is cacheable`);
        expect(response.headers.has("content-security-policy"), `${mode} 404 has no Content-Security-Policy header`);
        const page = await response.text();
        expect(page.includes("Nothing at this address") && !page.includes('<div id="root">'), `${mode} did not serve the 404 page`);
      }
    },
  },
  {
    name: "link preview image is public",
    async run({ origin, get }) {
      const response = await get(`${origin}/og.png`);
      expect(response.status === 200, `status ${response.status}`);
      expect(response.headers.get("content-type") === "image/png", `content-type ${response.headers.get("content-type")}`);
    },
  },
];

/** A component's page from the build being smoke tested, and the title the build gave it. */
async function componentPage(dist: string): Promise<{ path: string; title: string } | null> {
  for await (const file of new Glob("**/*.html").scan({ cwd: dist })) {
    if (file === "index.html" || file === "404.html") continue;
    const title = /<title>[^<]*<\/title>/.exec(await Bun.file(path.join(dist, file)).text())?.[0];
    if (title) return { path: `/${file.replace(/\.html$/, "")}`, title };
  }
  return null;
}

function isHtml(response: Response): boolean {
  return response.headers.get("content-type")?.startsWith("text/html") === true;
}

function expect(condition: boolean, failure: string): asserts condition {
  if (!condition) throw new Error(failure);
}

async function runCheck(check: Check, context: Context): Promise<Outcome> {
  try {
    await check.run(context);
    return { name: check.name, status: "ok" };
  } catch (error) {
    return { name: check.name, status: "fail", reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function smoke(options: SmokeOptions): Promise<Outcome[]> {
  const send = options.fetch ?? fetch;
  const context: Context = {
    origin: options.origin.replace(/\/+$/, ""),
    siteUrl: options.siteUrl.replace(/\/+$/, ""),
    dist: options.dist,
    get: (url, headers) => send(url, { headers, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }),
  };
  const outcomes: Outcome[] = [];
  for (const check of checks) outcomes.push(await runCheck(check, context));
  return outcomes;
}

/** Prints one line per check and returns the exit code. */
export function report(outcomes: readonly Outcome[]): number {
  for (const { name, status, reason } of outcomes) {
    console.log(`${status.padEnd(4)}  ${name}${reason ? `: ${reason}` : ""}`);
  }
  return outcomes.some(outcome => outcome.status === "fail") ? 1 : 0;
}
