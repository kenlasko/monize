'use client';

import { type FocusEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DASHBOARD_HERO_SETS,
  type DashboardHeroSet,
  type DashboardHeroSetChoice,
} from './widget-config';

/** How long one set stays on screen in Auto. */
export const HERO_CYCLE_MS = 60_000;
/**
 * When Auto mounts the set off screen, counted from the first set having
 * loaded: halfway to the first slide, so it arrives drawn, and well clear of
 * the first paint and the price refresh that follows it.
 */
export const HERO_PRELOAD_MS = 30_000;

interface UseHeroCycleOptions {
  choice: DashboardHeroSetChoice;
  hasInvestments: boolean;
  /** The page's first load is over: the set on screen has what it asked for. */
  settled: boolean;
}

/** Spread on the hero's root: how Auto knows the pointer is over it. */
export interface HeroHoldProps {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}

/** Spread on what a change moves or acts on: the track of sets, and the dots. */
export interface HeroFocusProps {
  onFocus: (event: FocusEvent<HTMLElement>) => void;
}

interface HeroCycle {
  /** The sets on the track, in order; one when there is nothing to slide to. */
  sets: readonly DashboardHeroSet[];
  active: DashboardHeroSet;
  /** Mounted so far: what is on screen, was shown, or is being readied. */
  mounted: ReadonlySet<DashboardHeroSet>;
  /** False until the first change, so a page settling into place does not slide. */
  animate: boolean;
  /** The reader picked a set: show it now, and stop alternating. */
  choose: (set: DashboardHeroSet) => void;
  holdProps: HeroHoldProps;
  focusProps: HeroFocusProps;
}

/**
 * Which set the hero shows. `auto` alternates every minute where the reader has
 * investments; a chosen set stays. A reader can move to the other set at any
 * time, in either mode. On Auto that ends the alternating until the dashboard is
 * opened again: content that moves by itself has to be something the reader can
 * stop. It also never moves under them: a change due while the pointer is over
 * the hero, or the keyboard focus is in a set or on the dots, is skipped until
 * the next minute. Not the greeting beside them: leaving Customize puts the focus
 * on its gear, and Auto would look broken to the reader who just chose it. Nor a
 * focus a click left behind, which nobody sees and nothing takes away.
 */
export function useHeroCycle({ choice, hasInvestments, settled }: UseHeroCycleOptions): HeroCycle {
  const home: DashboardHeroSet = choice === 'auto' ? 'netWorth' : choice;
  const [view, setView] = useState<DashboardHeroSet | null>(null);
  const [visited, setVisited] = useState<ReadonlySet<DashboardHeroSet>>(new Set());
  const [animate, setAnimate] = useState(false);
  const [preloaded, setPreloaded] = useState(false);
  const [stopped, setStopped] = useState(false);

  // A change in the hero settings dialog starts again from what was chosen.
  const [prevChoice, setPrevChoice] = useState(choice);
  if (prevChoice !== choice) {
    setPrevChoice(choice);
    setView(null);
    setAnimate(false);
    setStopped(false);
  }

  const sets = hasInvestments ? DASHBOARD_HERO_SETS : ([home] as const);
  const wanted = view ?? home;
  const active = sets.includes(wanted) ? wanted : sets[0];
  const canCycle = choice === 'auto' && sets.length > 1;
  const cycling = canCycle && !stopped;

  const goTo = useCallback((set: DashboardHeroSet) => {
    setVisited((prev) => new Set(prev).add(set));
    setAnimate(true);
    setView(set);
  }, []);
  const choose = useCallback(
    (set: DashboardHeroSet) => {
      setStopped(true);
      goTo(set);
    },
    [goTo],
  );

  const pointerInside = useRef(false);
  const focusRoot = useRef<HTMLElement | null>(null);
  const holdProps = useMemo<HeroHoldProps>(
    () => ({
      onPointerEnter: () => {
        pointerInside.current = true;
      },
      onPointerLeave: () => {
        pointerInside.current = false;
      },
    }),
    [],
  );
  const focusProps = useMemo<HeroFocusProps>(
    () => ({
      // Where to look for the focus, not whether it is there: a control removed
      // while focused reports no blur, and would hold the hero for good.
      onFocus: (event) => {
        focusRoot.current = event.currentTarget;
      },
    }),
    [],
  );

  useEffect(() => {
    if (!cycling) return;
    const id = setInterval(() => {
      // A hidden tab keeps its place, and the reader comes back to what they left.
      if (document.visibilityState === 'hidden') return;
      const focused = document.activeElement;
      const keyboardInside = focusRoot.current?.contains(focused) && focused?.matches(':focus-visible');
      if (pointerInside.current || keyboardInside) return;
      goTo(active === 'netWorth' ? 'portfolio' : 'netWorth');
    }, HERO_CYCLE_MS);
    return () => clearInterval(id);
  }, [cycling, active, goTo]);

  useEffect(() => {
    if (!cycling || !settled) return;
    const id = setTimeout(() => setPreloaded(true), HERO_PRELOAD_MS);
    return () => clearTimeout(id);
  }, [cycling, settled]);

  const mounted = new Set<DashboardHeroSet>([active, ...visited]);
  if (preloaded && canCycle) sets.forEach((set) => mounted.add(set));

  return { sets, active, mounted, animate, choose, holdProps, focusProps };
}
