/**
 * Which window comes forward when the person returns to a running Monize: the
 * Dock icon on macOS, a second launch, a `monize://` link. The main window
 * exists but is hidden while the data folder moves, with the server behind it
 * stopped, so until the restart that ends a move the progress window stands
 * in for it.
 */
export function frontWindow(input: {
  readonly mainWindowOpen: boolean;
  readonly moving: boolean;
}): "main" | "splash" {
  return input.mainWindowOpen && !input.moving ? "main" : "splash";
}
