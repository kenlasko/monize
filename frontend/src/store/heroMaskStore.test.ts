import { describe, it, expect, beforeEach } from "vitest";
import { useHeroMaskStore, HERO_MASK_STORAGE_KEY } from "./heroMaskStore";

describe("heroMaskStore", () => {
  beforeEach(() => {
    useHeroMaskStore.setState({ maskHeadline: false });
    window.localStorage.clear();
  });

  it("leaves the headline unmasked until this browser turns masking on", () => {
    expect(useHeroMaskStore.getState().maskHeadline).toBe(false);
  });

  it("stores only the flag in this browser", () => {
    useHeroMaskStore.getState().setMaskHeadline(true);
    const stored = window.localStorage.getItem(HERO_MASK_STORAGE_KEY);
    expect(JSON.parse(stored!).state).toEqual({ maskHeadline: true });
  });

  it("writes nothing when the flag does not change", () => {
    useHeroMaskStore.getState().setMaskHeadline(false);
    expect(window.localStorage.getItem(HERO_MASK_STORAGE_KEY)).toBeNull();
  });

  it.each([
    ["a stored choice", { maskHeadline: true }, true],
    ['a stored "off"', { maskHeadline: false }, false],
    ["a value that is not a boolean", { maskHeadline: "yes" }, false],
    ["a truncated entry", {}, false],
  ])("rehydrates %s", async (_label, state, expected) => {
    window.localStorage.setItem(
      HERO_MASK_STORAGE_KEY,
      JSON.stringify({ state, version: 0 }),
    );
    await useHeroMaskStore.persist.rehydrate();
    expect(useHeroMaskStore.getState().maskHeadline).toBe(expected);
  });
});
