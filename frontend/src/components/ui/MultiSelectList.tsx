"use client";

import {
  Fragment,
  useState,
  useRef,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { HOVER_ROW_ON_CARD } from "@/components/ui/Card";
import { cn, inputBaseClasses } from "@/lib/utils";
import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { searchIncludes } from "@/lib/helpers/search-match";
import { isTouchDevice } from "@/lib/touch-device";
import { OptionPills } from "./OptionPills";

export interface MultiSelectOption {
  value: string;
  label: string;
  parentId?: string | null; // For hierarchical options
  children?: MultiSelectOption[]; // Child options
  /**
   * Close a group after this option: the row that follows it is drawn with a
   * rule above it. Suppressed while searching, because the list is flattened
   * to matches and the boundary the rule marks no longer holds, and it draws
   * nothing when this option is the last one left.
   */
  separatorAfter?: boolean;
  /**
   * Heading this option sits under, drawn the way the account switcher draws
   * its "Favourites" / "Other accounts" sections. A heading opens wherever the
   * group changes between consecutive visible options, so the caller decides
   * the order by ordering `options`; a group whose every option a search hid
   * takes its heading with it. Omit on every option for a flat list.
   */
  group?: string;
  /** A mark drawn between the checkbox and the label: an account's institution logo. */
  icon?: ReactNode;
}

export interface FlatMultiSelectOption extends MultiSelectOption {
  level: number;
  hasChildren: boolean;
  parentValue?: string;
}

/** The options in the order they are drawn, each with its depth, and a lookup by value. */
export function flattenOptions(options: MultiSelectOption[]): {
  flatOptions: FlatMultiSelectOption[];
  optionMap: Map<string, MultiSelectOption>;
} {
  const flatOptions: FlatMultiSelectOption[] = [];
  const optionMap = new Map<string, MultiSelectOption>();
  const addOptions = (
    opts: MultiSelectOption[],
    level: number,
    parentValue?: string,
  ) => {
    opts.forEach((opt) => {
      const hasChildren = opt.children !== undefined && opt.children.length > 0;
      flatOptions.push({ ...opt, level, hasChildren, parentValue });
      optionMap.set(opt.value, opt);
      if (opt.children && hasChildren)
        addOptions(opt.children, level + 1, opt.value);
    });
  };
  // Separate parent (top-level) and child options
  addOptions(
    options.filter((o) => !o.parentId),
    0,
  );
  return { flatOptions, optionMap };
}

/**
 * A panel list with more options than this scrolls, so what is ticked in it is
 * drawn at its top as well: a chip opened a list of sixty categories at the
 * first of them, with the one the chip named out of view.
 */
const CHOSEN_FIRST_ABOVE = 10;

/** Select All and Clear: words with a target a thumb can hit around them. */
const LIST_COMMAND =
  "inline-flex min-h-11 items-center rounded px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:min-h-7";

/** Whether two lists of ids say the same, in the same order. */
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a === b || (a.length === b.length && a.every((id, i) => id === b[i]));

interface MultiSelectListBaseProps {
  options: MultiSelectOption[];
  value: string[];
  /** Whether `value` is the options unticked (see `onSelectionChange`). */
  exclude?: boolean;
  /**
   * The most options the list may name, ticked or (in "all except" mode)
   * left out. A change that would pass it is refused with a message saying
   * how to get there another way.
   */
  maxSelected?: number;
  showSearch?: boolean;
  /** Put the cursor in the search box as the list appears (never on a touch device). */
  autoFocusSearch?: boolean;
  /** The search box's placeholder and name; "Search..." without one. */
  searchLabel?: string;
  /** Names the list for a screen reader, where no field label does. */
  ariaLabel?: string;
  onCreateNew?: () => void;
  createNewLabel?: string;
  /** Keep each option on one line, for a list sized to its longest option. */
  nowrap?: boolean;
  /**
   * `menu` is the list inside a dropdown, which bounds its height; `panel` is
   * the list in the filter panel, with taller rows and a height of its own.
   */
  variant?: "menu" | "panel";
  /**
   * `pills` draws each option as a pill that is on or off instead of a row
   * with a tick box: for a flat list of short names, where a hierarchy, a
   * group heading and a rule have nothing to hang on.
   */
  optionStyle?: "rows" | "pills";
  /** What Clear does with nothing typed, where the options shown are not all that is ticked. */
  onClear?: () => void;
  /** What Select All does with nothing typed, where that is more than ticking the options shown. */
  onSelectAll?: () => void;
  /** What a search looks through, where that is more than the options shown. */
  searchOptions?: MultiSelectOption[];
  /** A control of the caller's own, between Select All and Clear. */
  action?: ReactNode;
  /** The caller's own rows above the options, scrolled with them. */
  above?: (search: ListSearch) => ReactNode;
  /** The caller's own rows under the last option, scrolled with them. */
  below?: (search: ListSearch) => ReactNode;
  /** The caller's own foot, always in view. */
  foot?: ReactNode;
  /** The text of a list with nothing in it. */
  noOptionsLabel?: string;
}

/** The list's search, for what a caller draws around the options. */
export interface ListSearch {
  /** Empty while nothing is typed. */
  text: string;
  matches: (label: string) => boolean;
  clear: () => void;
}

/**
 * Every list reports its changes: through `onChange`, through
 * `onSelectionChange`, or both. The type refuses one with neither.
 */
export type MultiSelectHandlers =
  | {
      onChange: (values: string[]) => void;
      onSelectionChange?: (values: string[], exclude: boolean) => void;
    }
  | {
      onChange?: (values: string[]) => void;
      /**
       * Offer the "all except" mode (a flat list of options only): Select all
       * with no search typed ticks every option and from then on `value` holds
       * the options UNticked, so "every payee but these" is a short list. Every
       * change arrives here with the mode it is in; `exclude` is the current one.
       */
      onSelectionChange: (values: string[], exclude: boolean) => void;
    };

export type MultiSelectListProps = MultiSelectListBaseProps &
  MultiSelectHandlers;

/**
 * The searchable list of tick boxes itself, with Select all and Clear: what
 * `MultiSelect` drops down and what a filter panel section shows in place.
 * Its search and its refusal message last as long as it is on screen.
 */
export function MultiSelectList({
  options,
  value,
  onChange,
  onSelectionChange,
  exclude = false,
  maxSelected,
  showSearch = true,
  autoFocusSearch = false,
  searchLabel,
  ariaLabel,
  onCreateNew,
  createNewLabel = "Create new...",
  nowrap = false,
  variant = "menu",
  optionStyle = "rows",
  onClear,
  onSelectAll,
  searchOptions,
  action,
  above,
  below,
  foot,
  noOptionsLabel,
}: MultiSelectListProps) {
  const t = useTranslations("common");
  const isPanel = variant === "panel";
  const [searchText, setSearchText] = useState("");
  // In the filter panel nothing ticked already means everything, so Select All
  // sets no filter: the ticks are shown for the reader to take some off, and
  // `value` stays empty until they do.
  const [allTicked, setAllTicked] = useState(false);
  if (allTicked && value.length > 0) setAllTicked(false);
  // Ticks taken out since Select All: all of them put back are no filter again.
  const [fromAll, setFromAll] = useState(false);
  const [limitHit, setLimitHit] = useState<
    null | "tick" | "search" | "exclude"
  >(null);
  // A refused change's message belongs to the list it was refused on: it goes
  // when the search changes or the dropdown closes.
  const changeSearch = (text: string) => {
    setSearchText(text);
    setLimitHit(null);
  };
  const excludable = onSelectionChange !== undefined;
  const excluding = excludable && exclude;

  // What the list was opened on, drawn first. It stays as it is while the
  // reader ticks, or rows would move under the pointer, and is taken again only
  // when something outside the list (Clear all, a saved filter) changes it.
  const [seen, setSeen] = useState(value);
  const [sent, setSent] = useState<string[] | null>(null);
  const [first, setFirst] = useState({ ids: value, excluding });
  if (!sameIds(seen, value)) {
    setSeen(value);
    setSent(null);
    if (sent === null || !sameIds(sent, value)) setFirst({ ids: value, excluding });
  }

  /**
   * Report a change. A list longer than `maxSelected` that grows is refused,
   * in either mode: the request it would become cannot be sent (the
   * register's URL). The message says what to do instead: with a search
   * typed, clear it so Select All leaves nothing out; ticking by hand, use
   * Select All; leaving out too many, there is no shorter way to say it.
   */
  const emit = (next: string[], nextExclude: boolean = excluding) => {
    const grows = nextExclude !== excluding || next.length > value.length;
    if (maxSelected !== undefined && next.length > maxSelected && grows) {
      setLimitHit(
        nextExclude
          ? "exclude"
          : !excludable
            ? "tick"
            : searchText
              ? "search"
              : "tick",
      );
      return;
    }
    setLimitHit(null);
    setAllTicked(false);
    setSent(next);
    if (onSelectionChange) onSelectionChange(next, nextExclude);
    else onChange?.(next);
  };
  const searchInputRef = useRef<HTMLInputElement>(null);

  const listed = searchText && searchOptions ? searchOptions : options;
  const { flatOptions, optionMap } = useMemo(
    () => flattenOptions(listed),
    [listed],
  );
  const ticks = useMemo(
    () =>
      allTicked && value.length === 0
        ? flatOptions.map((option) => option.value)
        : value,
    [allTicked, value, flatOptions],
  );
  // Membership is asked once per drawn row; a Set keeps a list of thousands
  // from scanning the whole selection for every one of them.
  const valueSet = useMemo(() => new Set(ticks), [ticks]);

  // Get all descendant IDs for a parent option by traversing children arrays
  const getDescendantIds = (parentValue: string): string[] => {
    const descendants: string[] = [];
    const findInOption = (opt: MultiSelectOption) => {
      if (opt.children) {
        opt.children.forEach((child) => {
          descendants.push(child.value);
          findInOption(child);
        });
      }
    };
    const parent = optionMap.get(parentValue);
    if (parent) {
      findInOption(parent);
    }
    return descendants;
  };

  // Check selection state for a parent option
  const getSelectionState = (
    optionValue: string,
    hasChildren: boolean,
  ): "none" | "some" | "all" => {
    if (excluding) {
      return valueSet.has(optionValue) ? "none" : "all";
    }
    if (!hasChildren) {
      return valueSet.has(optionValue) ? "all" : "none";
    }

    const descendantIds = getDescendantIds(optionValue);
    if (descendantIds.length === 0) {
      return valueSet.has(optionValue) ? "all" : "none";
    }

    const selectedCount = descendantIds.filter((id) => valueSet.has(id)).length;
    const parentSelected = valueSet.has(optionValue);

    if (selectedCount === 0 && !parentSelected) return "none";
    if (selectedCount === descendantIds.length && parentSelected) return "all";
    return "some";
  };

  // Handle option toggle
  const handleToggle = (optionValue: string, hasChildren: boolean) => {
    if (excluding) {
      // `value` is the options left out: unticking adds one, ticking frees it.
      emit(
        valueSet.has(optionValue)
          ? value.filter((v) => v !== optionValue)
          : [...value, optionValue],
      );
      return;
    }
    const currentlySelected = valueSet.has(optionValue);
    let newValue: string[];

    if (hasChildren) {
      // Parent option - toggle all descendants
      const descendantIds = getDescendantIds(optionValue);
      const allIds = [optionValue, ...descendantIds];

      if (currentlySelected) {
        // Uncheck parent and all descendants
        newValue = ticks.filter((v) => !allIds.includes(v));
      } else {
        // Check parent and all descendants
        newValue = [...new Set([...ticks, ...allIds])];
      }
    } else {
      // Child option - toggle just this one
      if (currentlySelected) {
        newValue = ticks.filter((v) => v !== optionValue);
      } else {
        newValue = [...ticks, optionValue];
      }

      // Update parent state based on children
      const flatOption = flatOptions.find((o) => o.value === optionValue);
      if (flatOption?.parentValue) {
        const parentOpt = optionMap.get(flatOption.parentValue);
        if (parentOpt?.children) {
          const allSiblingsSelected = parentOpt.children.every((sibling) =>
            sibling.value === optionValue
              ? !currentlySelected
              : newValue.includes(sibling.value),
          );

          if (
            allSiblingsSelected &&
            !newValue.includes(flatOption.parentValue)
          ) {
            newValue.push(flatOption.parentValue);
          } else if (
            !allSiblingsSelected &&
            newValue.includes(flatOption.parentValue)
          ) {
            newValue = newValue.filter((v) => v !== flatOption.parentValue);
          }
        }
      }
    }

    if (fromAll) {
      const next = new Set(newValue);
      if (flatOptions.every((option) => next.has(option.value))) {
        tickAll();
        return;
      }
    }
    emit(newValue);
  };

  // Filter options by search
  const filteredOptions = useMemo(() => {
    if (!searchText) return flatOptions;
    return flatOptions.filter((opt) => searchIncludes(opt.label, searchText));
  }, [flatOptions, searchText]);

  // Select all / clear all - only affects visible (filtered) options. With
  // no search typed and the "all except" mode on offer, they switch modes
  // instead: every option ticked is the empty exclude list, none is the empty
  // ticked list.
  const tickAll = () => {
    if (value.length > 0) emit([]);
    setAllTicked(true);
    setFromAll(true);
  };

  const handleSelectAll = () => {
    if (onSelectAll && !searchText) {
      onSelectAll();
      return;
    }
    if (excludable && !searchText) {
      emit([], true);
      return;
    }
    if (isPanel && !searchText) {
      tickAll();
      return;
    }
    const visibleValues = filteredOptions.map((o) => o.value);
    if (excluding) {
      const visible = new Set(visibleValues);
      emit(value.filter((v) => !visible.has(v)));
      return;
    }
    // Add all visible options to current selection
    emit([...new Set([...ticks, ...visibleValues])]);
  };

  const handleClearAll = () => {
    if (!searchText) setFromAll(false);
    if (onClear && !searchText) {
      onClear();
      return;
    }
    if (excludable && !searchText) {
      emit([], false);
      return;
    }
    const visibleValues = filteredOptions.map((o) => o.value);
    if (excluding) {
      emit([...new Set([...value, ...visibleValues])]);
      return;
    }
    // Remove only visible options from current selection
    const visible = new Set(visibleValues);
    emit(ticks.filter((v) => !visible.has(v)));
  };

  // Pills are few and in view: ticking every one of them is no filter, and
  // there is nothing to gain from a button that does it.
  const offersSelectAll = optionStyle === "rows" || searchText !== "";

  // Not on a touch device, where focus would raise the keyboard over the list.
  useEffect(() => {
    if (autoFocusSearch && !isTouchDevice())
      searchInputRef.current?.focus({ preventScroll: true });
  }, [autoFocusSearch]);

  const inset = isPanel ? "px-0" : "px-3";

  const chosenFirst = useMemo(() => {
    if (
      !isPanel ||
      optionStyle !== "rows" ||
      searchText !== "" ||
      flatOptions.length <= CHOSEN_FIRST_ABOVE ||
      first.excluding !== excluding
    ) {
      return [];
    }
    const ids = new Set(first.ids);
    // All of them first is the list itself, drawn twice.
    if (flatOptions.every(({ value: id }) => ids.has(id))) return [];
    // One ticked with everything under it is one choice.
    return flatOptions.filter(
      ({ value: id, parentValue }) =>
        ids.has(id) && !(parentValue !== undefined && ids.has(parentValue)),
    );
  }, [isPanel, optionStyle, searchText, flatOptions, first, excluding]);

  /** `flat` names a child's parent in its label, where the row is out of its place under it. */
  const drawRow = (option: FlatMultiSelectOption, flat: boolean, ruled: boolean) => {
    const selectionState = getSelectionState(option.value, option.hasChildren);
    const isChecked = selectionState === "all";
    const isIndeterminate = selectionState === "some";
    const parentLabel = option.parentValue
      ? optionMap.get(option.parentValue)?.label
      : null;
    return (
      <label
        key={option.value}
        className={cn(
          "flex items-center cursor-pointer",
          // The box stands at the panel's own edge and the row lights up a
          // little past it on both sides.
          isPanel
            ? "-mx-2 min-h-11 rounded-md px-2 py-1.5 sm:min-h-9"
            : "px-3 py-2",
          HOVER_ROW_ON_CARD,
          option.hasChildren && "font-medium",
          ruled && "mt-1",
          ruled &&
            (isPanel
              ? "relative before:absolute before:inset-x-2 before:top-0 before:border-t before:border-gray-200 dark:before:border-gray-700"
              : "border-t border-gray-200 dark:border-gray-700"),
        )}
        style={{
          paddingLeft: `${(flat ? 0 : option.level * 1.25) + (isPanel ? 0.5 : 0.75)}rem`,
        }}
      >
        <input
          type="checkbox"
          checked={isChecked}
          ref={(el) => {
            if (el) el.indeterminate = isIndeterminate;
          }}
          onChange={() => handleToggle(option.value, option.hasChildren)}
          className={cn(
            "h-4 w-4 rounded border-gray-300 text-blue-600",
            "focus-visible:ring-blue-500 focus-visible:ring-offset-0",
            "dark:border-gray-500 dark:bg-gray-700 dark:focus-visible:ring-blue-400",
          )}
        />
        {option.icon != null && (
          <span aria-hidden="true" className="ml-2 flex shrink-0">
            {option.icon}
          </span>
        )}
        <span
          className={cn(
            "ml-2 text-sm text-gray-900 dark:text-gray-100",
            option.hasChildren && "font-medium",
            nowrap && "whitespace-nowrap",
          )}
        >
          {flat && parentLabel && (
            <span className="text-gray-500 dark:text-gray-400">
              {parentLabel} &rsaquo;{" "}
            </span>
          )}
          {option.label}
          {/* On screen the parent stands above it. */}
          {!flat && parentLabel && (
            <>
              {" "}
              <span className="sr-only">({parentLabel})</span>
            </>
          )}
        </span>
      </label>
    );
  };
  const headingClass = cn(
    "pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400",
    inset,
  );
  const search: ListSearch = {
    text: searchText,
    matches: (label) => searchIncludes(label, searchText),
    clear: () => changeSearch(""),
  };
  const noOptions = noOptionsLabel ?? t("multiSelect.noOptions");

  return (
    <>
      {/* Search input */}
      {showSearch && (
        <div
          className={
            isPanel
              ? "pb-2"
              : "p-2 border-b border-gray-200 dark:border-gray-700"
          }
        >
          <div className="relative">
            <input
              ref={searchInputRef}
              type="text"
              value={searchText}
              onChange={(e) => changeSearch(e.target.value)}
              onKeyDown={(e) => {
                // One press empties the box, the next one closes the panel.
                if (!isPanel || e.key !== "Escape" || searchText === "") return;
                e.preventDefault();
                e.stopPropagation();
                changeSearch("");
              }}
              placeholder={searchLabel ?? t("multiSelect.search")}
              aria-label={searchLabel ?? t("multiSelect.search")}
              className={cn(inputBaseClasses, "min-h-11 pr-11! text-sm sm:min-h-0 sm:pr-9! dark:bg-gray-700")}
            />
            {searchText && (
              <button
                type="button"
                onClick={() => {
                  changeSearch("");
                  searchInputRef.current?.focus();
                }}
                aria-label={t("multiSelect.clearSearch")}
                className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded text-gray-500 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:right-1 sm:size-8 dark:text-gray-400 dark:hover:text-gray-200"
              >
                <XMarkIcon className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Select All / Clear */}
      <div
        className={cn(
          "flex items-center justify-between text-sm",
          isPanel ? "pb-1" : "py-1",
          inset,
          !isPanel && "border-b border-gray-200 dark:border-gray-700",
        )}
      >
        {offersSelectAll && (
          <button
            type="button"
            onClick={handleSelectAll}
            className={cn(LIST_COMMAND, "-ml-2 text-blue-700 hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200")}
          >
            {t("multiSelect.selectAll")}
          </button>
        )}
        {action}
        <button
          type="button"
          onClick={handleClearAll}
          className={cn(LIST_COMMAND, "-mr-2 ml-auto text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100")}
        >
          {t("multiSelect.clear")}
        </button>
      </div>
      {limitHit && (
        <p
          role="alert"
          className={cn(
            "py-2 text-xs text-amber-700 dark:text-amber-400 border-b border-gray-200 dark:border-gray-700",
            inset,
          )}
        >
          {limitHit === "search"
            ? t("multiSelect.tooManyClearSearch", { max: maxSelected ?? 0 })
            : limitHit === "tick" && excludable
              ? t("multiSelect.tooManyUseSelectAll", { max: maxSelected ?? 0 })
              : t("multiSelect.tooMany", { max: maxSelected ?? 0 })}
        </p>
      )}

      {/* Options list */}
      <div
        role={ariaLabel ? "group" : undefined}
        aria-label={ariaLabel}
        className={
          isPanel
            ? // The phone sheet scrolls as one; a second scroller inside it would
              // catch the thumb.
              "-mx-2 px-2 lg:max-h-[min(26rem,50dvh)] lg:overflow-y-auto lg:overscroll-contain"
            : "flex-1 min-h-0 overflow-auto py-1"
        }
      >
        {above?.(search)}
        {chosenFirst.length > 0 && (
          <div
            role="group"
            aria-label={t(excluding ? "multiSelect.leftOut" : "multiSelect.chosen")}
            className="mb-1 border-b border-gray-200 pb-1 dark:border-gray-700"
          >
            <p className={cn(headingClass, "pt-0")}>
              {t(excluding ? "multiSelect.leftOut" : "multiSelect.chosen")}
            </p>
            {chosenFirst.map((option) => drawRow(option, true, false))}
          </div>
        )}
        {filteredOptions.length === 0 && !onCreateNew ? (
          <div className={cn("py-2 text-sm text-gray-500 dark:text-gray-400", inset)}>
            {noOptions}
          </div>
        ) : (
          <>
            {filteredOptions.length === 0 && (
              <div className={cn("py-2 text-sm text-gray-500 dark:text-gray-400", inset)}>
                {noOptions}
              </div>
            )}
            {optionStyle === "pills" && (
              <OptionPills
                options={filteredOptions}
                isOn={(option) => getSelectionState(option, false) === "all"}
                onToggle={(option) => handleToggle(option, false)}
              />
            )}
            {optionStyle === "rows" &&
              filteredOptions.map((option, index) => {
                // A heading opens each run of options sharing a group, and
                // stays while searching (unlike the rule) because it names
                // what the matches under it are, not a boundary between rows.
                const opensSection =
                  option.group !== undefined &&
                  filteredOptions[index - 1]?.group !== option.group;
                const isSearching = searchText.length > 0;

                // The rule belongs to the row below the boundary rather than
                // to a divider element of its own, so it cannot outlive the
                // rows it separates when a search empties one side.
                const startsGroup =
                  !isSearching &&
                  filteredOptions[index - 1]?.separatorAfter === true;

                // When searching, the hierarchy is flattened to the matches.
                const row = drawRow(option, isSearching, startsGroup);
                if (!opensSection) return row;
                return (
                  <Fragment key={option.value}>
                    <p
                      className={cn(
                        headingClass,
                        index > 0 &&
                          "mt-1 border-t border-gray-200 dark:border-gray-700",
                      )}
                    >
                      {option.group}
                    </p>
                    {row}
                  </Fragment>
                );
              })}
          </>
        )}
        {below?.(search)}
      </div>
      {foot}

      {/* Create new option */}
      {onCreateNew && (
        <div className="border-t border-gray-200 dark:border-gray-700">
          <button
            type="button"
            onClick={onCreateNew}
            className={cn(
              "flex items-center gap-2 w-full px-3 py-2 text-sm",
              "text-green-700 dark:text-green-400",
              "hover:bg-green-50 dark:hover:bg-green-900/30",
            )}
          >
            <PlusIcon className="w-4 h-4" aria-hidden="true" />
            {createNewLabel}
          </button>
        </div>
      )}
    </>
  );
}
