import { describe, it, expect, beforeEach } from "vitest";
import { useHeroMaskStore, HERO_MASK_STORAGE_KEY } from "./heroMaskStore";

describe("heroMaskStore", () => {
  beforeEach(() => {
    useHeroMaskStore.setState({ maskHeadline: false, hidden: false });
    window.localStorage.clear();
  });

  it("shows the figures until this browser hides them", () => {
    expect(useHeroMaskStore.getState().maskHeadline).toBe(false);
    expect(useHeroMaskStore.getState().hidden).toBe(false);
  });

  it("stores only the flags in this browser", () => {
    useHeroMaskStore.getState().setHidden(true);
    const stored = window.localStorage.getItem(HERO_MASK_STORAGE_KEY);
    expect(JSON.parse(stored!).state).toEqual({
      maskHeadline: false,
      hidden: true,
    });
  });

  it("writes nothing when a flag does not change", () => {
    useHeroMaskStore.getState().setMaskHeadline(false);
    useHeroMaskStore.getState().setHidden(false);
    expect(window.localStorage.getItem(HERO_MASK_STORAGE_KEY)).toBeNull();
  });

  it("hides the figures as soon as the every-visit default is turned on", () => {
    useHeroMaskStore.getState().setMaskHeadline(true);
    expect(useHeroMaskStore.getState().hidden).toBe(true);
  });

  it("leaves the figures as they are when the default is turned off", () => {
    useHeroMaskStore.setState({ maskHeadline: true, hidden: true });
    useHeroMaskStore.getState().setMaskHeadline(false);
    expect(useHeroMaskStore.getState().hidden).toBe(true);
  });

  it("starts a visit hidden only when the default says so", () => {
    useHeroMaskStore.getState().startVisit();
    expect(useHeroMaskStore.getState().hidden).toBe(false);

    useHeroMaskStore.setState({ maskHeadline: true, hidden: false });
    useHeroMaskStore.getState().startVisit();
    expect(useHeroMaskStore.getState().hidden).toBe(true);
  });

  it.each([
    ["a stored choice", { maskHeadline: true, hidden: false }, true, false],
    ["a stored hide", { maskHeadline: false, hidden: true }, false, true],
    ['a stored "off"', { maskHeadline: false, hidden: false }, false, false],
    ["an entry from before the eye", { maskHeadline: true }, true, true],
    ["values that are not booleans", { maskHeadline: "yes", hidden: 1 }, false, false],
    ["a truncated entry", {}, false, false],
  ])("rehydrates %s", async (_label, state, mask, hidden) => {
    window.localStorage.setItem(
      HERO_MASK_STORAGE_KEY,
      JSON.stringify({ state, version: 0 }),
    );
    await useHeroMaskStore.persist.rehydrate();
    expect(useHeroMaskStore.getState().maskHeadline).toBe(mask);
    expect(useHeroMaskStore.getState().hidden).toBe(hidden);
  });
});
