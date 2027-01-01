import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build, type BuildOptions } from "vite";
import { cardStylesPlugin } from "./cardStylesPlugin.ts";

/** Two cards, each with styles of its own, and both with a kit's: a module's and plain ones. The page itself uses the kit's too. */
const FILES = {
  "index.html": `<script type="module" src="/main.ts"></script>`,
  "main.ts": `import "./app.css"; import "./kit.module.css"; void import("./live/a/Glow/preview.tsx"); void import("./live/b/Dial/preview.tsx");`,
  "app.css": "body { margin: 0 }",
  "kit.module.css": ".kit { color: red }",
  "kit.css": ".plain { color: green }",
  "live/a/Glow/preview.tsx": `import "../../../kit.css"; import "./plain.css"; import kit from "../../../kit.module.css"; import own from "./Glow.module.css"; console.log(kit.kit, own.glow);`,
  "live/a/Glow/Glow.module.css": ".glow { color: gold }",
  "live/a/Glow/plain.css": ".glowing { color: gold }",
  "live/b/Dial/preview.tsx": `import "../../../kit.css"; import "./plain.css"; import kit from "../../../kit.module.css"; import own from "./Dial.module.css"; console.log(kit.kit, own.dial);`,
  "live/b/Dial/Dial.module.css": ".dial { color: blue }",
  "live/b/Dial/plain.css": ".dialling { color: blue }",
};
let root = "";

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "card-styles-")));
  for (const [file, text] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
});
afterAll(() => rm(root, { recursive: true, force: true }));

const built = (options: BuildOptions = {}) => build({ root, configFile: false, logLevel: "silent", plugins: [cardStylesPlugin()], build: { write: false, ...options } });
const grouped = (test: RegExp): BuildOptions => ({ rolldownOptions: { output: { codeSplitting: { groups: [{ name: "styles", test }] } } } });

test("a card may wait for its own styles and those it shares, plain or not", async () => {
  await built();
});

test("one file for the cards' styles, module or plain, makes each wait for the other's", async () => {
  await expect(built(grouped(/\/live\/.*\.css$/))).rejects.toThrow(/a\/Glow for live\/b\/Dial/);
  await expect(built(grouped(/\/live\/.*plain\.css$/))).rejects.toThrow(/a\/Glow for live\/b\/Dial\/plain\.css/);
});

test("one file for every style makes every page wait for the cards'", async () => {
  await expect(built(grouped(/\.css$/))).rejects.toThrow(/every page for live\//);
  await expect(built({ cssCodeSplit: false })).rejects.toThrow("cssCodeSplit");
});
