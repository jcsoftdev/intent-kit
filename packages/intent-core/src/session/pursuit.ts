import type {
  ActionResult,
  Failure,
  FailureCode,
  GoalStep,
  GoalTrail,
  Interpretation,
  InterpretationClient,
  PursuitMarks,
  SessionState,
} from '../contracts/index.js';
import type { Command, IntentSession } from './session.js';

export const DEFAULT_GOAL_STEPS = 6;

export interface GoalPursuitOptions {
  readonly maxSteps?: number;
  readonly continuesAfter?: (result: ActionResult) => boolean;
  readonly describeResult?: (result: ActionResult) => string | undefined;
  readonly onExhausted?: (trail: GoalTrail) => void;
}

export interface GoalPursuit {
  client(inner: InterpretationClient): InterpretationClient;
  session(inner: IntentSession): IntentSession;
}

interface PlannedStep {
  readonly capabilityId: string;
  readonly summary: string;
}

interface Pursued {
  readonly goal: string;
  readonly command: Command;
  readonly steps: readonly GoalStep[];
  marks: PursuitMarks;
  planned: PlannedStep | undefined;
  question: string | undefined;
}

const NOTHING_WAS_DONE: ReadonlySet<FailureCode> = new Set([
  'ENTITY_NOT_FOUND',
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'NOT_AVAILABLE',
  'CONFLICT',
  'STALE_PLAN',
  'NAVIGATION_FAILED',
  'ROUTE_NOT_READY',
]);

const LEAVES_NO_CORRECTION: ReadonlySet<FailureCode> = new Set([
  'CONFIRMATION_DECLINED',
  'ABORTED',
  'RATE_LIMITED',
]);

const canCorrect = ({ stage, code, appCode, retryable }: Failure): boolean =>
  !retryable &&
  stage !== 'interpretation' &&
  stage !== 'presentation' &&
  !LEAVES_NO_CORRECTION.has(code) &&
  (appCode !== undefined || NOTHING_WAS_DONE.has(code));

const marksOf = (
  value: Exclude<Interpretation, { status: 'replied' | 'unsupported' }>,
  earlier: PursuitMarks,
): PursuitMarks => {
  const confirm = value.confirm ?? earlier.confirm;
  const pursues = value.pursues ?? earlier.pursues;
  return {
    ...(confirm === undefined ? {} : { confirm }),
    ...(pursues === undefined ? {} : { pursues }),
  };
};

const extended = ({ goal, steps }: Pursued, latest: GoalStep): GoalTrail => ({
  goal,
  steps: [...steps, latest],
});

const received = (pursued: Pursued, value: Interpretation): Interpretation => {
  switch (value.status) {
    case 'unsupported':
      return value;
    case 'replied':
      pursued.question = value.expectsAnswer ? value.message : undefined;
      return value;
    case 'incomplete':
    case 'ambiguous':
      pursued.marks = marksOf(value, pursued.marks);
      return value;
    case 'complete': {
      const marks = marksOf(value, pursued.marks);
      pursued.marks = marks;
      pursued.planned =
        marks.pursues === undefined
          ? undefined
          : { capabilityId: value.draft.capabilityId, summary: value.summary };
      return { ...value, ...marks };
    }
  }
};

export const createGoalPursuit = ({
  maxSteps = DEFAULT_GOAL_STEPS,
  continuesAfter = () => true,
  describeResult = () => undefined,
  onExhausted,
}: GoalPursuitOptions = {}): GoalPursuit => {
  let pursued: Pursued | undefined;

  const stepAfter = (state: SessionState, current: Pursued): GoalStep | undefined => {
    const { planned, marks } = current;
    if (planned === undefined) {
      return undefined;
    }
    if (state.name === 'completed') {
      if (marks.pursues !== 'nextStep' || !continuesAfter(state.result)) {
        return undefined;
      }
      const result = describeResult(state.result);
      return {
        kind: 'action',
        ...planned,
        outcome: 'done',
        ...(result === undefined ? {} : { result }),
      };
    }
    if (state.name === 'failed' && canCorrect(state.failure)) {
      const { code, appCode } = state.failure;
      return {
        kind: 'action',
        ...planned,
        outcome: 'failed',
        code,
        ...(appCode === undefined ? {} : { appCode }),
      };
    }
    return undefined;
  };

  return {
    client: (inner) => ({
      async interpret(input, options) {
        if (input.kind === 'utterance') {
          const { trail } = input.context;
          pursued = {
            goal: trail?.goal ?? input.text,
            steps: trail?.steps ?? [],
            command: { text: input.text, source: input.source, context: input.context },
            marks: {},
            planned: undefined,
            question: undefined,
          };
        }
        const mine = pursued;
        const outcome = await inner.interpret(input, options);
        return outcome.ok && mine !== undefined && mine === pursued
          ? { ok: true, value: received(mine, outcome.value) }
          : outcome;
      },
    }),
    session(inner) {
      inner.subscribe((state) => {
        const current = pursued;
        const latest = current === undefined ? undefined : stepAfter(state, current);
        if (current === undefined || latest === undefined) {
          return;
        }
        const trail = extended(current, latest);
        pursued = undefined;
        if (trail.steps.length >= maxSteps) {
          onExhausted?.(trail);
          return;
        }
        void inner.submit({
          text: trail.goal,
          source: current.command.source,
          context: { ...current.command.context, trail },
        });
      });
      const forgetting =
        (end: () => void): (() => void) =>
        () => {
          pursued = undefined;
          end();
        };
      return {
        ...inner,
        submit(command) {
          const current = pursued;
          const question = current?.question;
          pursued = undefined;
          return inner.submit(
            current === undefined || question === undefined
              ? command
              : {
                  ...command,
                  context: {
                    ...command.context,
                    trail: extended(current, {
                      kind: 'question',
                      question,
                      answer: command.text,
                    }),
                  },
                },
          );
        },
        cancel: forgetting(() => inner.cancel()),
        reset: forgetting(() => inner.reset()),
      };
    },
  };
};
