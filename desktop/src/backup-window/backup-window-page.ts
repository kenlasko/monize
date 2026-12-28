/**
 * The Backups page's only script, loaded by `backup-window.html` under a CSP
 * that allows no inline script. Every string goes through `textContent`. The
 * form is filled in once, and again after a save, so a status that changes
 * underneath never undoes what the person is choosing. Compiled by
 * `tsconfig.splash.json` with the DOM library, and wrapped in a function
 * because the page scripts are plain scripts of one program.
 */
(() => {
  interface Schedule {
    enabled: boolean;
    frequency: string;
    hour: number;
  }
  interface View {
    text: Record<string, string>;
    frequencies: { value: string; label: string }[];
    prompting: boolean;
    title: string;
    folder: string | null;
    folderNote: string;
    localNote: string;
    schedule: Schedule | null;
    onExit: boolean;
    status: string[];
    problems: string[];
    busy: boolean;
  }
  interface Bridge {
    view(): Promise<unknown>;
    chooseFolder(): Promise<unknown>;
    removeFolder(): Promise<unknown>;
    save(choice: unknown): Promise<unknown>;
    backUpNow(): Promise<unknown>;
    openFolder(): Promise<unknown>;
    later(): Promise<unknown>;
    never(): Promise<unknown>;
    subscribe(listener: () => void): void;
  }

  function byId<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (element === null) throw new Error(`backup-window.html has no #${id}`);
    return element as T;
  }

  const enabled = byId<HTMLInputElement>("enabled");
  const frequency = byId<HTMLSelectElement>("frequency");
  const hour = byId<HTMLSelectElement>("hour");
  const onExit = byId<HTMLInputElement>("on-exit");
  let text: Record<string, string> = {};
  /** The schedule is in the form, so it is the person's from now on. */
  let filled = false;

  function setText(id: string, value: string): void {
    byId(id).textContent = value;
  }

  function option(value: string, label: string): HTMLOptionElement {
    const element = document.createElement("option");
    element.value = value;
    element.textContent = label;
    return element;
  }

  function paragraphs(id: string, lines: string[], className: string): void {
    byId(id).replaceChildren(
      ...lines.map((line) => {
        const element = document.createElement("p");
        element.className = className;
        element.textContent = line;
        return element;
      }),
    );
  }

  function showFormState(): void {
    frequency.disabled = !enabled.checked;
    hour.disabled = !enabled.checked;
    setText(
      "hour-label",
      frequency.value.startsWith("every") ? text.starting : text.at,
    );
  }

  function fill(view: View): void {
    onExit.checked = view.onExit;
    if (view.schedule === null) return;
    frequency.replaceChildren(
      ...view.frequencies.map(({ value, label }) => option(value, label)),
    );
    hour.replaceChildren(
      ...Array.from({ length: 24 }, (_, value) =>
        option(
          String(value),
          new Date(2000, 0, 1, value).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          }),
        ),
      ),
    );
    enabled.checked = view.schedule.enabled;
    frequency.value = view.schedule.frequency;
    hour.value = String(view.schedule.hour);
    filled = true;
  }

  function render(view: View): void {
    text = view.text;
    document.title = text.title;
    setText("title", view.title);
    setText("intro", text.intro);
    setText("encrypted", text.encrypted);

    setText("folder-heading", text.folderHeading);
    setText("folder", view.folder ?? text.noFolder);
    setText("folder-note", view.folderNote);
    setText("local-note", view.localNote);
    const choose = byId("choose");
    choose.textContent =
      view.folder === null ? text.chooseFolder : text.changeFolder;
    choose.className = view.folder === null ? "primary" : "";
    setText("remove", text.removeFolder);
    byId("remove").hidden = view.folder === null;

    setText("when-heading", text.whenHeading);
    setText("enabled-label", text.schedule);
    setText("missed", text.missed);
    setText("on-exit-label", text.onExit);
    if (!filled) fill(view);
    byId<HTMLFieldSetElement>("schedule").disabled = view.schedule === null;
    showFormState();

    setText("status-heading", text.statusHeading);
    paragraphs("status", view.status, "");
    paragraphs("problems", view.problems, "problem");
    const backUpNow = byId<HTMLButtonElement>("back-up-now");
    backUpNow.textContent = text.backUpNow;
    backUpNow.disabled = view.busy || view.schedule === null;
    setText("open-folder", text.showFolder);

    setText("save", text.save);
    byId<HTMLButtonElement>("save").disabled = !filled;
    byId("save").className = view.folder === null ? "" : "primary";
    setText("later", text.later);
    setText("never", text.never);
    byId("later").hidden = !view.prompting;
    byId("never").hidden = !view.prompting;
  }

  const bridge = (window as unknown as { monizeBackup?: Bridge }).monizeBackup;
  if (bridge === undefined) return;

  async function refresh(): Promise<void> {
    const view = (await bridge?.view()) as View | null;
    if (view !== null && view !== undefined) render(view);
  }

  function showFolderError(message: unknown): void {
    const shown = typeof message === "string" ? message : "";
    setText("folder-error", shown);
    byId("folder-error").hidden = shown === "";
  }

  async function save(): Promise<void> {
    if (bridge === undefined) return;
    const button = byId<HTMLButtonElement>("save");
    button.disabled = true;
    const message = await bridge.save({
      enabled: enabled.checked,
      frequency: frequency.value,
      hour: Number(hour.value),
      onExit: onExit.checked,
    });
    button.disabled = false;
    setText("message", typeof message === "string" ? message : "");
    await refresh();
  }

  enabled.addEventListener("change", showFormState);
  frequency.addEventListener("change", showFormState);
  byId("choose").addEventListener("click", () => {
    setText("message", "");
    void bridge.chooseFolder().then(showFolderError);
  });
  byId("remove").addEventListener("click", () => {
    showFolderError(null);
    void bridge.removeFolder();
  });
  byId("save").addEventListener("click", () => void save());
  byId("back-up-now").addEventListener("click", () => void bridge.backUpNow());
  byId("open-folder").addEventListener("click", () => void bridge.openFolder());
  byId("later").addEventListener("click", () => void bridge.later());
  byId("never").addEventListener("click", () => void bridge.never());
  bridge.subscribe(() => void refresh());
  void refresh();
})();
