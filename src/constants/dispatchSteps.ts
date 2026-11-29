/**
 * The dispatch wizard: how many steps it has and their numbers. Two steps (WH-444): the details, then the items with
 * the save; there is no Review step.
 * The step names are text: `dispatchSteps()` in src/components/DispatchStepIndicator.tsx.
 */
export const DISPATCH_STEP_COUNT = 2;

/**
 * Step numbers for easy reference
 */
export const DISPATCH_STEP_NUMBERS = {
  INFO: 1,
  ITEMS: 2,
} as const;

/**
 * Get completed steps array for StepIndicator
 */
export function getDispatchCompletedSteps(currentStep: number): number[] {
  return Array.from({ length: currentStep - 1 }, (_, i) => i + 1);
}
