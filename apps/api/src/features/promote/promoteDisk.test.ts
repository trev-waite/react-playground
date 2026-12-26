import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IdeaProject } from "@react-playground/api";
import { defaultIdeaDraft } from "@react-playground/api";
import { IdeaError } from "../ideas/ideaError";
import { publishIdeaToDisk } from "./promoteDisk";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function root(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "publish-disk-"));
  directories.push(dir);
  return dir;
}

const idea: IdeaProject = {
  schemaVersion: 3,
  id: "11111111-1111-4111-8111-111111111111",
  revision: 1,
  name: "Morph Blob",
  componentName: "MorphBlob",
  draft: defaultIdeaDraft(),
  sourceFile: "source.tsx",
  sourceDigest: "daa35f325bfc72d3c725365ba6481373d18f998b17ed5b185e56d7f5fada37bf",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("publishIdeaToDisk", () => {
  test("publishes atomically and treats exact retries as success", async () => {
    const playground = await root();
    expect((await publishIdeaToDisk(playground, idea, "shapes")).reused).toBe(false);
    expect((await publishIdeaToDisk(playground, idea, "shapes")).reused).toBe(true);
  });

  test("overwrites a Live component whose files already exist", async () => {
    const playground = await root();
    await publishIdeaToDisk(playground, idea, "shapes");
    const componentPath = path.join(
      playground,
      "shapes",
      "MorphBlob",
      "MorphBlob.tsx",
    );
    await writeFile(componentPath, "export function MorphBlob() {}\n");
    const previewPath = path.join(path.dirname(componentPath), "preview.tsx");
    const previewBefore = await stat(previewPath);
    const componentBefore = await stat(componentPath);
    const published = await publishIdeaToDisk(playground, idea, "shapes");
    expect(published.reused).toBe(false);
    const next = await readFile(componentPath, "utf8");
    expect(next).not.toBe("export function MorphBlob() {}\n");
    expect(next).toContain("export function MorphBlob");
    expect((await stat(previewPath)).ino).toBe(previewBefore.ino);
    expect((await stat(previewPath)).mtimeMs).toBe(previewBefore.mtimeMs);
    expect((await stat(componentPath)).ino).not.toBe(componentBefore.ino);
    expect((await readdir(path.dirname(componentPath))).sort()).toEqual(["MorphBlob.tsx", "preview.tsx"]);
  });

  test("updates only the component of a finished card", async () => {
    const playground = await root();
    await publishIdeaToDisk(playground, idea, "shapes");
    const card = path.join(playground, "shapes", "MorphBlob");
    const kept = {
      "preview.tsx": 'export const meta = { title: "Tuned" };\n',
      "MorphBlob.test.ts": 'test("morphs", () => {});\n',
      "MorphBlobPreview.module.css": ".stage { color: #fff; }\n",
    };
    for (const [name, content] of Object.entries(kept)) await writeFile(path.join(card, name), content);
    await writeFile(path.join(card, "MorphBlob.tsx"), "export function MorphBlob() {}\n");

    const published = await publishIdeaToDisk(playground, idea, "shapes");

    expect(published.reused).toBe(false);
    expect(await readFile(path.join(card, "MorphBlob.tsx"), "utf8")).toContain("sliders = SLIDERS");
    for (const [name, content] of Object.entries(kept)) {
      expect(await readFile(path.join(card, name), "utf8")).toBe(content);
    }
    expect((await readdir(card)).sort()).toEqual([
      "MorphBlob.test.ts",
      "MorphBlob.tsx",
      "MorphBlobPreview.module.css",
      "preview.tsx",
    ]);
  });

  test("a finished card that is already up to date is left untouched", async () => {
    const playground = await root();
    await publishIdeaToDisk(playground, idea, "shapes");
    const card = path.join(playground, "shapes", "MorphBlob");
    await writeFile(path.join(card, "preview.tsx"), 'export const meta = { title: "Tuned" };\n');
    await writeFile(path.join(card, "MorphBlob.test.ts"), 'test("morphs", () => {});\n');
    const before = await stat(path.join(card, "MorphBlob.tsx"));

    expect((await publishIdeaToDisk(playground, idea, "shapes")).reused).toBe(true);
    expect((await stat(path.join(card, "MorphBlob.tsx"))).mtimeMs).toBe(before.mtimeMs);
  });

  test("gives a component that lost its preview a starting one", async () => {
    const playground = await root();
    await publishIdeaToDisk(playground, idea, "shapes");
    const card = path.join(playground, "shapes", "MorphBlob");
    await rm(path.join(card, "preview.tsx"));

    expect((await publishIdeaToDisk(playground, idea, "shapes")).reused).toBe(false);
    expect(await readFile(path.join(card, "preview.tsx"), "utf8")).toContain("<MorphBlob />");
  });

  test("publishes beside stray files in a folder that holds no card yet", async () => {
    const playground = await root();
    const card = path.join(playground, "shapes", "MorphBlob");
    await mkdir(card, { recursive: true });
    await writeFile(path.join(card, "notes.txt"), "user file");

    await publishIdeaToDisk(playground, idea, "shapes");

    expect((await readdir(card)).sort()).toEqual(["MorphBlob.tsx", "notes.txt", "preview.tsx"]);
    expect(await readFile(path.join(card, "notes.txt"), "utf8")).toBe("user file");
  });

  test("refuses a folder whose preview belongs to another component", async () => {
    const playground = await root();
    const card = path.join(playground, "shapes", "MorphBlob");
    await mkdir(card, { recursive: true });
    await writeFile(path.join(card, "preview.tsx"), "export default function Other() {}\n");
    try {
      await publishIdeaToDisk(playground, idea, "shapes");
      throw new Error("expected conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(IdeaError);
      expect((error as IdeaError).code).toBe("destination_exists");
    }
    expect((await readdir(card)).sort()).toEqual(["preview.tsx"]);
    expect(await readFile(path.join(card, "preview.tsx"), "utf8")).toBe("export default function Other() {}\n");
  });

  test("rejects reserved Live folders", async () => {
    const playground = await root();
    await expect(
      publishIdeaToDisk(playground, idea, "experimental"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      publishIdeaToDisk(playground, idea, "shells"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      publishIdeaToDisk(playground, idea, "kit"),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  test("a component published into a family folder is a member of the family's card", async () => {
    const playground = await root();
    await mkdir(path.join(playground, "controls"), { recursive: true });
    await writeFile(path.join(playground, "controls", "family.ts"), "export const meta = {};\n");
    await publishIdeaToDisk(playground, idea, "controls");
    const preview = await readFile(path.join(playground, "controls", "MorphBlob", "preview.tsx"), "utf8");
    expect(preview).toContain("export const meta: FamilyMemberMeta = {");
    expect(preview).not.toContain("surface");
    expect(preview).toContain("return <MorphBlob />;");
  });
});
