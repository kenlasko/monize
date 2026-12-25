import { posix, win32 } from "path";

import {
  installDirOf,
  installsItsOwnUpdates,
  MAC_BUILDS_ARE_SIGNED,
  macDownloadUrl,
  runsFromTemporaryPlace,
} from "./mac-app";

const INSTALLED = "/Applications/Monize.app/Contents/MacOS/Monize";

describe("installsItsOwnUpdates", () => {
  it("does everywhere but on an unsigned Mac build", () => {
    expect(installsItsOwnUpdates("win32")).toBe(true);
    expect(installsItsOwnUpdates("linux")).toBe(true);
    expect(installsItsOwnUpdates("darwin")).toBe(MAC_BUILDS_ARE_SIGNED);
  });
});

describe("macDownloadUrl", () => {
  it("is the disk image of that version's release", () => {
    expect(macDownloadUrl("1.25.0-beta.7")).toBe(
      "https://github.com/kenlasko/monize/releases/download/v1.25.0-beta.7/Monize-1.25.0-beta.7-arm64.dmg",
    );
  });

  it("follows the release it was found in when that has a longer tag", () => {
    expect(macDownloadUrl("1.25.0-beta.7", "v1.25.0-beta.7.2")).toBe(
      "https://github.com/kenlasko/monize/releases/download/v1.25.0-beta.7.2/Monize-1.25.0-beta.7-arm64.dmg",
    );
  });

  it("cannot be led elsewhere by a version or a tag", () => {
    expect(new URL(macDownloadUrl("1", "../../x?y#z")).pathname).toMatch(
      /^\/kenlasko\/monize\/releases\/download\/\.\.%2F/,
    );
    expect(new URL(macDownloadUrl("1/../../../x?y#z")).pathname).toMatch(
      /^\/kenlasko\/monize\/releases\/download\/v1%2F/,
    );
  });
});

describe("installDirOf", () => {
  it("is the whole bundle on macOS", () => {
    expect(installDirOf(INSTALLED, posix.dirname, "darwin")).toBe(
      "/Applications/Monize.app",
    );
  });

  it("is the executable's folder anywhere else", () => {
    expect(
      installDirOf("C:\\Programs\\Monize\\Monize.exe", win32.dirname, "win32"),
    ).toBe("C:\\Programs\\Monize");
    expect(
      installDirOf("/x/electron/dist/electron", posix.dirname, "darwin"),
    ).toBe("/x/electron/dist");
  });
});

describe("runsFromTemporaryPlace", () => {
  it("knows the disk image and macOS's own temporary copy", () => {
    expect(
      runsFromTemporaryPlace(
        "/Volumes/Monize 1.25.0/Monize.app/Contents/MacOS/Monize",
      ),
    ).toBe(true);
    expect(
      runsFromTemporaryPlace(
        "/private/var/folders/x/T/AppTranslocation/1-2/d/Monize.app/Contents/MacOS/Monize",
      ),
    ).toBe(true);
  });

  it("leaves an installed application alone", () => {
    expect(runsFromTemporaryPlace(INSTALLED)).toBe(false);
    expect(runsFromTemporaryPlace(`/Users/a${INSTALLED}`)).toBe(false);
  });
});
