import { syncedFolder } from "./synced-folder";

describe("syncedFolder", () => {
  const mac = { platform: "darwin", homeDir: "/Users/a" } as const;
  const windows = { platform: "win32", homeDir: "C:\\Users\\a" } as const;

  it.each([
    [
      "/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Monize",
      "iCloud Drive",
    ],
    [
      "/Users/a/Library/CloudStorage/GoogleDrive-a@example.com/My Drive/M",
      "GoogleDrive",
    ],
    ["/Users/a/Library/CloudStorage/OneDrive-Personal/Monize", "OneDrive"],
    ["/Users/a/Dropbox/Monize", "Dropbox"],
    ["/Users/a/Documents/Dropbox/Monize", "Dropbox"],
    ["/Volumes/Big/kDrive/Monize", "kDrive"],
  ])("knows %s on a Mac", (folder, service) => {
    expect(syncedFolder(folder, mac)).toEqual({ service, certain: true });
  });

  it.each(["/Users/a/Documents/Monize", "/users/A/desktop/Monize"])(
    "says %s only may be synced: iCloud Drive can be told to",
    (folder) => {
      expect(syncedFolder(folder, mac)).toEqual({
        service: "iCloud Drive",
        certain: false,
      });
    },
  );

  it.each([
    "/Users/a/Library/Application Support/Monize",
    "/Users/a/Library/CloudStorage",
    "/Users/b/Documents/Monize",
    "/Users/a/Monize",
    "/Volumes/Big/Dropbox-old/Monize",
  ])("leaves %s alone", (folder) => {
    expect(syncedFolder(folder, mac)).toBeNull();
  });

  it.each([
    ["C:\\Users\\a\\OneDrive\\Documents\\Monize", "OneDrive"],
    ["C:\\Users\\a\\OneDrive - Contoso\\Monize", "OneDrive"],
    ["D:\\Dropbox (Personal)\\Monize", "Dropbox"],
    ["G:\\My Drive\\Monize", "My Drive"],
    ["C:\\Users\\a\\iCloudDrive\\Monize", "iCloudDrive"],
  ])("knows %s on Windows", (folder, service) => {
    expect(syncedFolder(folder, windows)).toEqual({ service, certain: true });
  });

  it.each([
    "C:\\Users\\a\\AppData\\Local\\Monize",
    "C:\\Users\\a\\Documents\\Monize",
    "D:\\Monize",
  ])("leaves %s alone on Windows", (folder) => {
    expect(syncedFolder(folder, windows)).toBeNull();
  });
});
