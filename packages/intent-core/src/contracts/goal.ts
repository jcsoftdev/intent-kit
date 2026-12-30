import type { FailureCode } from './failure.js';

export type GoalStep =
  | {
      readonly kind: 'action';
      readonly capabilityId: string;
      readonly outcome: 'done' | 'failed';
      readonly summary?: string;
      readonly result?: string;
      readonly code?: FailureCode;
      readonly appCode?: string;
    }
  | { readonly kind: 'question'; readonly question: string; readonly answer: string };

export type Pursues = 'nextStep' | 'correction';

export interface GoalTrail {
  readonly goal: string;
  readonly steps: readonly GoalStep[];
}
