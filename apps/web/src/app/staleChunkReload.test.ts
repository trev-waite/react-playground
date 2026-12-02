import { describe, expect, test } from "bun:test";
import { claimReload, installStaleChunkReload } from "./staleChunkReload";

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: key => items.get(key) ?? null,
    key: index => [...items.keys()][index] ?? null,
    removeItem: key => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

function fakeWindow(storage: () => Storage) {
  const events = new EventTarget();
  let reloads = 0;
  const target = {
    addEventListener: events.addEventListener.bind(events),
    get sessionStorage() {
      return storage();
    },
    location: { reload: () => void reloads++ },
  } as unknown as Window;
  installStaleChunkReload(target);
  return {
    failChunk() {
      const event = new Event("vite:preloadError", { cancelable: true });
      events.dispatchEvent(event);
      return event.defaultPrevented;
    },
    get reloads() {
      return reloads;
    },
  };
}

describe("stale chunk reload", () => {
  test("a failed chunk reloads the page once and stops Vite from throwing", () => {
    const page = fakeWindow(memoryStorage);
    expect(page.failChunk()).toBe(true);
    expect(page.reloads).toBe(1);
  });

  test("a chunk that fails again right after the reload is left to fail", () => {
    const storage = memoryStorage();
    expect(claimReload(() => storage, 1_000)).toBe(true);
    expect(claimReload(() => storage, 5_000)).toBe(false);
    expect(claimReload(() => storage, 12_000)).toBe(true);
  });

  test("without session storage it never reloads, so it can't loop", () => {
    const page = fakeWindow(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(page.failChunk()).toBe(false);
    expect(page.reloads).toBe(0);
  });
});
