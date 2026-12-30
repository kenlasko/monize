'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { useHelpStore } from '@/store/helpStore';
import { useTourStore } from '@/store/tourStore';
import { toursApi } from '@/lib/tours-api';
import { createLogger } from '@/lib/logger';
import { helpTarget } from '@/lib/docs-links';
import { selectSessionReady } from '@/lib/session-ready';
import { findTourAnchor } from '@/lib/tours/anchors';
import { getTourById } from '@/lib/tours/registry';
import type { TourStepLink } from '@/lib/tours/types';
import { backTargetIndex, isStepReachable } from '@/lib/tours/navigation';
import { stepRequirementsMet } from '@/lib/tours/step-requirements';
import {
  resolveTourRequirements,
  type TourRequirementMap,
} from '@/lib/tours/requirements';
import { useTourAnchor } from '@/hooks/useTourAnchor';
import { useAnchorRect } from '@/hooks/useAnchorRect';
import { SCROLL_SETTLE_MS } from '@/hooks/useHighlightTarget';
import { holdScrollWhileSettling } from '@/lib/scroll-settle';
import { TourSpotlight } from './TourSpotlight';
import { TourTooltip } from './TourTooltip';

const logger = createLogger('Tours');

const DEFAULT_ANCHOR_TIMEOUT = 5000;
const POST_NAV_ANCHOR_TIMEOUT = 10000;
/**
 * Grace period for the step after a skip, when no navigation is involved. The
 * overlay renders nothing while waiting for an anchor, so a skip into a step
 * that cannot possibly resolve -- skipping "choose a currency" leaves the
 * conversion step with nothing to point at -- would otherwise blank the screen
 * for the full timeout, once per step in the run. The anchor is either already
 * on the page or a re-render away, so this only has to outlast a paint.
 */
const SKIP_ANCHOR_TIMEOUT = 1200;
/** Interactive appear-waits should not auto-skip; the user drives them. */
const INTERACTIVE_TIMEOUT = 600000;
/**
 * Pause after a watched element disappears before advancing, so a closing
 * `pushHistory` Modal's history.back() settles before the tour's next-step
 * navigation runs (otherwise the two history operations collide).
 */
const DISAPPEAR_ADVANCE_DELAY = 350;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Drives an active guided tour: navigates to each step's screen, waits for its
 * anchor, renders the spotlight + tooltip, and handles interactive advancement,
 * graceful skips, and dismissal. Mounted once in the root layout beside
 * WhatsNewHost. All transitions run through the tourStore (event/effect
 * callbacks), never component setState in effects.
 */
export function TourHost() {
  const t = useTranslations('tours');
  const pathname = usePathname();
  const router = useRouter();
  const sessionReady = useAuthStore(selectSessionReady);

  const active = useTourStore((s) => s.active);
  const progressLoaded = useTourStore((s) => s.progressLoaded);
  const setProgress = useTourStore((s) => s.setProgress);
  const setPhase = useTourStore((s) => s.setPhase);
  const setExpectedRoute = useTourStore((s) => s.setExpectedRoute);
  const next = useTourStore((s) => s.next);
  const back = useTourStore((s) => s.back);
  const skip = useTourStore((s) => s.skip);
  const omit = useTourStore((s) => s.omit);
  const finish = useTourStore((s) => s.finish);
  const endTour = useTourStore((s) => s.endTour);
  const startTour = useTourStore((s) => s.startTour);

  const showingOutro = active?.showSkippedOutro ?? false;
  const step = active && !showingOutro ? active.steps[active.stepIndex] : null;

  // --- Anchor resolution for the current step ---------------------------------
  const navigated = !!step && active?.expectedRoute === step.route;
  // A navigation still gets the long timeout even mid-skip: a cold route load
  // is slow for honest reasons, and cutting it short would skip a step that
  // was about to resolve.
  const anchorTimeout =
    step?.anchorTimeoutMs ??
    (navigated
      ? POST_NAV_ANCHOR_TIMEOUT
      : active?.fastForward
        ? SKIP_ANCHOR_TIMEOUT
        : DEFAULT_ANCHOR_TIMEOUT);
  const anchorEnabled =
    !!active &&
    !showingOutro &&
    (active.phase === 'waiting-anchor' || active.phase === 'active');
  const { element: anchorElement, status: anchorStatus } = useTourAnchor(
    step?.anchorId ?? null,
    { enabled: anchorEnabled, timeoutMs: anchorTimeout },
  );
  const anchorRect = useAnchorRect(anchorElement);

  // --- Interactive appear target ---------------------------------------------
  const appearId =
    active && !showingOutro && active.phase === 'active' && step?.advance?.type === 'appear'
      ? step.advance.anchorId
      : null;
  const { status: appearStatus } = useTourAnchor(appearId, {
    enabled: !!appearId,
    timeoutMs: INTERACTIVE_TIMEOUT,
  });

  const reducedMotion = prefersReducedMotion();

  // --- Step requirements -----------------------------------------------------
  // Some steps are only worth showing when the user has the data they talk
  // about (the record-a-transaction walkthrough needs an account to record
  // against). Resolved lazily: nothing is fetched unless a running tour
  // actually has such a step. `null` = not resolved yet, so the step waits
  // rather than being omitted on a guess.
  const [requirements, setRequirements] = useState<TourRequirementMap | null>(
    null,
  );
  const needsRequirements =
    !!active && active.steps.some((s) => s.requires) && requirements === null;

  useEffect(() => {
    if (!needsRequirements) return;
    let cancelled = false;
    // The shared resolver, so the engine and the offer surfaces cannot disagree
    // about whether the user has the data a tour talks about. It treats a failed
    // lookup as "requirement met" rather than silently swallowing a section.
    resolveTourRequirements().then((resolved) => {
      if (!cancelled) setRequirements(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [needsRequirements]);

  // Omit a step whose requirement this user does not meet. Not a "skip": the
  // omission is deliberate, so it must not trigger the degraded-tour outro.
  useEffect(() => {
    if (!active || showingOutro || !requirements) return;
    if (!stepRequirementsMet(active.steps[active.stepIndex], requirements)) omit();
  }, [active, showingOutro, requirements, omit]);

  // Load progress once, when the session can be used.
  useEffect(() => {
    if (!sessionReady || progressLoaded) return;
    let cancelled = false;
    toursApi
      .getProgress()
      .then((progress) => {
        if (!cancelled) setProgress(progress);
      })
      .catch(logger.debug);
    return () => {
      cancelled = true;
    };
  }, [sessionReady, progressLoaded, setProgress]);

  // Navigate to the step's route, then move on to waiting for its anchor.
  useEffect(() => {
    if (!active || showingOutro || active.phase !== 'navigating') return;
    const s = active.steps[active.stepIndex];
    // A step whose requirement this user does not meet belongs to the omit
    // effect above. Navigating to its screen -- or skipping it as unreachable,
    // below -- would race that removal, and a deliberate omission would be
    // reported as a degraded tour. Also waits while the lookup is unresolved,
    // rather than navigating somewhere the user may not be going.
    if (!stepRequirementsMet(s, requirements)) return;
    // Route-agnostic step (no route/routeMatch): show it wherever we are.
    if (!s.route && !s.routeMatch) {
      setPhase('waiting-anchor');
      return;
    }
    const onRoute = s.routeMatch
      ? pathname.startsWith(s.routeMatch)
      : pathname === s.route;
    if (onRoute) {
      setPhase('waiting-anchor');
      return;
    }
    // A step pinned to a dynamic route the engine cannot construct
    // ('/accounts/<id>' from '/accounts') is reachable only by the user's own
    // navigation. Getting here any other way -- they skipped the step that asks
    // them to open the page -- means pushing `route` can never satisfy
    // `routeMatch`, so the engine would sit in this phase behind an overlay
    // that renders nothing. Skip the step instead of hanging the tour.
    if (!isStepReachable(s, pathname)) {
      skip();
      return;
    }
    if (s.route && active.expectedRoute !== s.route) {
      setExpectedRoute(s.route);
      router.push(s.route);
    }
  }, [
    active,
    showingOutro,
    pathname,
    requirements,
    router,
    setPhase,
    setExpectedRoute,
    skip,
  ]);

  // Anchor found -> show it. Timed out -> gracefully skip the step, unless it
  // asked to stand in for itself with a centered card (`fallbackWhenMissing`),
  // in which case it stays on screen and keeps its place in the counter.
  useEffect(() => {
    if (!active || showingOutro || active.phase !== 'waiting-anchor') return;
    if (anchorStatus === 'found') setPhase('active');
    else if (anchorStatus !== 'timeout') return;
    else if (active.steps[active.stepIndex]?.fallbackWhenMissing) {
      setPhase('missing');
    } else skip();
  }, [active, showingOutro, anchorStatus, setPhase, skip]);

  // Scroll the anchor into view once it is active, and keep it centered while
  // the page settles. The anchor can be on the page before the content above
  // it: on Settings the Payee Lookup wrapper exists while that section, Connected
  // Apps and the trusted devices are still loading, and their arrival pushed the
  // anchor back off screen after a single scroll (#3188). The hold gives way to
  // the reader's own scroll, tap or key, and ends with the step.
  const scrollStepIndex =
    active && active.phase === 'active' ? active.stepIndex : null;
  useEffect(() => {
    if (scrollStepIndex === null || !anchorElement) return;
    return holdScrollWhileSettling(() => {
      if (!anchorElement.isConnected) return true;
      anchorElement.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
      return false;
    }, SCROLL_SETTLE_MS).stop;
  }, [scrollStepIndex, anchorElement, reducedMotion]);

  // Interactive advancement: click on the anchor.
  useEffect(() => {
    if (!active || active.phase !== 'active' || !anchorElement) return;
    const s = active.steps[active.stepIndex];
    if (s.advance?.type !== 'click') return;
    const handler = () => next();
    anchorElement.addEventListener('click', handler, { capture: true });
    return () =>
      anchorElement.removeEventListener('click', handler, { capture: true });
  }, [active, anchorElement, next]);

  // Interactive advancement: a target appears (e.g. a form opens).
  useEffect(() => {
    if (appearId && appearStatus === 'found') next();
  }, [appearId, appearStatus, next]);

  // Interactive advancement: a target disappears (e.g. the user closes a form).
  useEffect(() => {
    if (!active || active.phase !== 'active') return;
    const s = active.steps[active.stepIndex];
    if (s.advance?.type !== 'disappear') return;
    const target = s.advance.anchorId;
    let seen = false;
    let advanceTimer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (findTourAnchor(target)) {
        seen = true;
        return;
      }
      if (seen && advanceTimer === undefined) {
        observer.disconnect();
        clearInterval(interval);
        cancelAnimationFrame(raf);
        // The watched element usually lived inside a `pushHistory` Modal (e.g.
        // the transaction form), whose close fires history.back(). Defer the
        // next-step navigation so that unwind settles first -- otherwise the
        // modal's back() pops the tour's router.push and strands/dismisses it.
        advanceTimer = setTimeout(next, DISAPPEAR_ADVANCE_DELAY);
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    const interval = setInterval(check, 250);
    const raf = requestAnimationFrame(check);
    return () => {
      observer.disconnect();
      clearInterval(interval);
      cancelAnimationFrame(raf);
      if (advanceTimer !== undefined) clearTimeout(advanceTimer);
    };
  }, [active, next]);

  // Interactive advancement: navigation to a matching route.
  useEffect(() => {
    if (!active || active.phase !== 'active') return;
    const s = active.steps[active.stepIndex];
    if (s.advance?.type !== 'route') return;
    const prefix = s.advance.route;
    if (prefix && pathname.startsWith(prefix)) next();
  }, [active, pathname, next]);

  // Unexpected navigation dismisses the tour. Engine-initiated navigation
  // (expectedRoute) and a route-advance step's own target are not "unexpected".
  useEffect(() => {
    if (!active || showingOutro || active.phase === 'navigating') return;
    const s = active.steps[active.stepIndex];
    // Route-agnostic steps never dismiss on navigation.
    if (!s.route && !s.routeMatch) return;
    const onStepRoute = s.routeMatch
      ? pathname.startsWith(s.routeMatch)
      : pathname === s.route;
    const expected =
      !!active.expectedRoute && pathname.startsWith(active.expectedRoute);
    const routeAdvanceTarget =
      s.advance?.type === 'route' &&
      !!s.advance.route &&
      pathname.startsWith(s.advance.route);
    if (onStepRoute || expected || routeAdvanceTarget) return;
    endTour('dismissed');
  }, [active, showingOutro, pathname, endTour]);

  // Esc ends the tour first (capture phase + stopPropagation), so a single Esc
  // during an in-modal step does not also close the form.
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        endTour('dismissed');
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => document.removeEventListener('keydown', handler, true);
  }, [active, endTour]);

  // --- Render ----------------------------------------------------------------
  if (!active) return null;
  // `missing` = the step's anchor never appeared and the step opted to stand in
  // for itself with a centered card rather than be skipped.
  const standingIn = active.phase === 'missing';
  const showOverlay = active.phase === 'active' || standingIn || showingOutro;
  if (!showOverlay) return null;

  const centered = showingOutro || standingIn || step?.anchorId == null;
  if (!centered && !anchorRect) return null; // still measuring the anchor rect

  // A stand-in card has no anchor, so nothing can be clicked or waited for: it
  // reads as a plain passive step whatever the step declared.
  const interactive =
    !showingOutro &&
    !standingIn &&
    !!step?.advance &&
    step.advance.type !== 'next';
  // Whether the spotlit control stays clickable. Interactive steps always are;
  // a passive step can opt in with `allowInteraction` when it asks the user to
  // type into the highlighted field but still advances with Next.
  const clickableAnchor =
    interactive || (!showingOutro && !!step?.allowInteraction);
  // Form-filling steps also need the dimmed area to pass clicks through: a
  // combobox list or date picker opened from the spotlit field renders outside
  // the cutout and would otherwise be covered by the dim.
  const passThrough = !showingOutro && !standingIn && !!step?.allowInteraction;
  // Coach-mark steps drop the dim entirely and park the card out of the way,
  // so the user can scan and use the whole page.
  const unobtrusive = !showingOutro && !standingIn && !!step?.unobtrusive;
  const leaveFocusToForm = !!anchorElement?.closest('[role="dialog"]');
  const isLast = showingOutro || active.stepIndex === active.steps.length - 1;
  const docsLink = active.tour.docs;
  // Only offer Back when there is a step behind that can actually be shown
  // again: inside a form the user has closed, the steps before this one are
  // unreachable, and offering Back there would strand the tour.
  const canBack =
    !showingOutro &&
    backTargetIndex(active.steps, active.stepIndex, pathname) !== null;

  const title = showingOutro
    ? t('controls.skippedTitle')
    : t(`${active.tour.i18nPrefix}.steps.${step!.id}.title`);
  const body = showingOutro
    ? t('controls.skippedBody')
    : t(
        `${active.tour.i18nPrefix}.steps.${step!.id}.${
          standingIn ? 'fallbackBody' : 'body'
        }`,
      );
  // Following a step's link ends the tour: completed from the last step,
  // dismissed from any other. The overlay would cover the help panel, and only
  // one tour runs at a time. Ended directly rather than through `finish`, which
  // could put up the skipped-steps card over the destination.
  const leaveForLink = () => endTour(isLast ? 'completed' : 'dismissed');
  const followLink = (link: TourStepLink) => {
    if (link.kind === 'guide') {
      leaveForLink();
      useHelpStore.getState().openAt(helpTarget(link.docs));
      return;
    }
    const target = getTourById(link.tourId);
    leaveForLink();
    if (target) startTour(target);
  };
  const links = showingOutro
    ? undefined
    : step?.links?.map((link) => ({
        id: link.id,
        label: t(`${active.tour.i18nPrefix}.steps.${step.id}.links.${link.id}`),
        onClick: () => followLink(link),
      }));
  const stepLabel = showingOutro
    ? ''
    : t('controls.stepCounter', {
        current: active.stepIndex + 1,
        total: active.steps.length,
      });

  return (
    <>
      <TourSpotlight
        rect={centered ? null : anchorRect}
        interactive={clickableAnchor}
        passThrough={passThrough}
        dim={!unobtrusive}
        reducedMotion={reducedMotion}
      />
      <TourTooltip
        rect={centered ? null : anchorRect}
        placement={step?.placement}
        title={title}
        body={body}
        stepLabel={stepLabel}
        progress={
          showingOutro
            ? undefined
            : { current: active.stepIndex + 1, total: active.steps.length }
        }
        corner={unobtrusive}
        interactive={interactive}
        isLast={isLast}
        canBack={canBack}
        reducedMotion={reducedMotion}
        leaveFocusToForm={leaveFocusToForm}
        onNext={next}
        onDone={finish}
        onBack={() => back(pathname)}
        onSkip={skip}
        onEnd={() => endTour('dismissed')}
        onReadGuide={
          !showingOutro && docsLink
            ? () => {
                useHelpStore.getState().openAt(helpTarget(docsLink));
                finish();
              }
            : undefined
        }
        links={links}
        labels={{
          next: t('controls.next'),
          back: t('controls.back'),
          done: t('controls.done'),
          endTour: t('controls.endTour'),
          tryIt: t('controls.tryIt'),
          skipStep: t('controls.skipStep'),
          move: t('controls.move'),
          readGuide: t('controls.readGuide'),
        }}
      />
    </>
  );
}
