import type { TourRequirement, TourStep } from './types';

/**
 * Every requirement a step names, as a list: `requires` takes one requirement
 * or several, and every reader asks the same question of either shape.
 */
export function stepRequirements(step: Pick<TourStep, 'requires'> | undefined): readonly TourRequirement[] {
  const requires = step?.requires;
  if (requires === undefined) return [];
  return typeof requires === 'string' ? [requires] : requires;
}

/**
 * Whether a step's requirements are all known to be met. `requirements` is
 * null until resolved, which counts as not met: the engine waits rather than
 * acting on a guess. A step with no requirement is always met.
 */
export function stepRequirementsMet(
  step: Pick<TourStep, 'requires'> | undefined,
  requirements: Readonly<Record<TourRequirement, boolean>> | null,
): boolean {
  return stepRequirements(step).every((requirement) => requirements?.[requirement] === true);
}
