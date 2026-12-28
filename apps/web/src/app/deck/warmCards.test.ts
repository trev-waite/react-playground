import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { LiveCard } from "../../lib/catalog";
import type { PreviewModule } from "../../lib/types";
import { warmCards } from "./warmCards";

const savedWindow = globalThis.window;
let idle: Map<number, () => void>;
let moving: boolean;
let fetched: string[];
let mounted: string[];
let arrive: Map<string, PromiseWithResolvers<PreviewModule>>;

beforeEach(() => {
  idle = new Map();
  moving = false;
  fetched = [];
  mounted = [];
  arrive = new Map();
  let id = 0;
  globalThis.window = {
    requestIdleCallback: (callback: () => void) => {
      idle.set(++id, callback);
      return id;
    },
    cancelIdleCallback: (request: number) => idle.delete(request),
  } as unknown as typeof window;
});

afterEach(() => {
  globalThis.window = savedWindow;
});

function card(slug: string): LiveCard {
  const load = () => {
    fetched.push(slug);
    const module = Promise.withResolvers<PreviewModule>();
    arrive.set(slug, module);
    return module.promise;
  };
  return { slug, members: [{ slug, title: slug, load }] } as unknown as LiveCard;
}

function warm(...slugs: string[]): () => void {
  return warmCards(slugs.map(card), () => moving, each => mounted.push(each.slug));
}

/** One idle moment, after whatever has arrived. */
async function idleMoment() {
  await Bun.sleep(0);
  const due = [...idle.values()];
  idle.clear();
  for (const callback of due) callback();
}

const module = {} as PreviewModule;

describe("warmCards", () => {
  test("fetches the whole queue before anything arrives, and mounts only the first", async () => {
    warm("a", "b", "c", "d");
    await idleMoment();
    expect(fetched).toEqual(["a", "b", "c", "d"]);
    for (const slug of ["d", "c", "b"]) arrive.get(slug)!.resolve(module);
    await idleMoment();
    expect(mounted).toEqual([]);
    arrive.get("a")!.resolve(module);
    await idleMoment();
    expect(mounted).toEqual(["a"]);
  });

  test("while the reader is moving, fetches only the first and mounts nothing", async () => {
    moving = true;
    warm("a", "b", "c");
    arrive.get("a")!.resolve(module);
    await idleMoment();
    await idleMoment();
    expect(fetched).toEqual(["a"]);
    expect(mounted).toEqual([]);
    moving = false;
    await idleMoment();
    expect(fetched).toEqual(["a", "b", "c"]);
    expect(mounted).toEqual(["a"]);
  });

  test("once stopped, neither fetches nor mounts, even if the first card is still on its way", async () => {
    warm("a", "b")();
    arrive.get("a")!.resolve(module);
    await idleMoment();
    await idleMoment();
    expect(fetched).toEqual(["a"]);
    expect(mounted).toEqual([]);
  });

  test("a card that fails to load still mounts, to show its error", async () => {
    warm("a", "b");
    arrive.get("a")!.reject(new Error("gone"));
    await idleMoment();
    expect(mounted).toEqual(["a"]);
  });
});
