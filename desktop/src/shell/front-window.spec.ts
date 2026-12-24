import { frontWindow } from "./front-window";

describe("frontWindow", () => {
  it("is the main window once there is one", () => {
    expect(frontWindow({ mainWindowOpen: true, moving: false })).toBe("main");
  });

  it("is the splash while Monize starts", () => {
    expect(frontWindow({ mainWindowOpen: false, moving: false })).toBe(
      "splash",
    );
  });

  it("is the progress window during a move, never the page of a stopped server", () => {
    expect(frontWindow({ mainWindowOpen: true, moving: true })).toBe("splash");
  });
});
