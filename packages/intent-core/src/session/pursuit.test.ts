import { expect, test } from 'vitest';
import type {
  ActionResult,
  Failure,
  GoalTrail,
  Interpretation,
  InterpretationInput,
  SessionState,
} from '../contracts/index.js';
import { createGoalPursuit } from './pursuit.js';
import type { GoalPursuitOptions } from './pursuit.js';
import type { Command, IntentSession } from './session.js';

type Ending = { readonly done: true } | { readonly failure: Failure };

const planned = (
  capabilityId: string,
  marks: { readonly pursues?: 'nextStep' | 'correction'; readonly confirm?: true } = {},
): Interpretation => ({
  status: 'complete',
  planId: capabilityId,
  draft: { capabilityId, version: 1, input: {} },
  summary: `did ${capabilityId}`,
  source: 'interpreter',
  ...marks,
});

const resultOf = (capabilityId: string): ActionResult => ({
  status: 'handedOff',
  planId: capabilityId,
  capabilityId,
  presentation: { status: 'presented' } as unknown as Extract<
    ActionResult,
    { status: 'handedOff' }
  >['presentation'],
});

const DONE: Ending = { done: true };
const failing = (failure: Partial<Failure>): Ending => ({
  failure: { stage: 'execution', code: 'CONFLICT', retryable: false, ...failure },
});

const harness = (
  interpretations: readonly Interpretation[],
  endings: readonly Ending[] = [],
  options: GoalPursuitOptions = {},
) => {
  const received: InterpretationInput[] = [];
  const plans: Interpretation[] = [];
  const remaining = [...interpretations];
  const ends = [...endings];
  const listeners = new Set<(state: SessionState) => void>();
  const pursuit = createGoalPursuit(options);
  let current: SessionState = { name: 'idle' };
  const move = (state: SessionState): void => {
    current = state;
    for (const listener of [...listeners]) {
      listener(state);
    }
  };
  const client = pursuit.client({
    async interpret(input) {
      received.push(input);
      return { ok: true, value: remaining.shift() ?? { status: 'unsupported', suggestions: [] } };
    },
  });
  const settle = (value: Interpretation): void => {
    plans.push(value);
    if (value.status === 'complete') {
      const ending = ends.shift() ?? DONE;
      move(
        'done' in ending
          ? { name: 'completed', result: resultOf(value.draft.capabilityId) }
          : { name: 'failed', failure: ending.failure },
      );
    } else if (value.status === 'replied') {
      move({
        name: 'replied',
        message: value.message,
        expectsAnswer: value.expectsAnswer,
        options: [],
      });
    } else if (value.status !== 'unsupported') {
      move({ name: 'clarifying', interpretation: value });
    }
  };
  const interpret = async (input: InterpretationInput): Promise<SessionState> => {
    const outcome = await client.interpret(input, { signal: new AbortController().signal });
    if (outcome.ok) {
      settle(outcome.value);
    }
    return current;
  };
  const inner = {
    state: () => current,
    subscribe(listener: (state: SessionState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    submit: ({ text, source, context }: Command) =>
      interpret({ kind: 'utterance', text, source, locale: 'es', context: context ?? {} }),
    answer: (answers: Record<string, string>) =>
      interpret({
        kind: 'continuation',
        locale: 'es',
        source: 'voice',
        continuation: { draft: { capabilityId: 'a.b', version: 1, input: {} }, answers },
        origin: 'interpreter',
      }),
    cancel: () => undefined,
    reset: () => undefined,
  } as unknown as IntentSession;
  const trails = (): readonly (GoalTrail | undefined)[] =>
    received.map((input) => (input.kind === 'utterance' ? input.context.trail : undefined));
  return { session: pursuit.session(inner), received, trails, plans };
};

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const GOAL: Command = {
  text: 'open it and add two',
  source: 'voice',
  context: { routeId: 'home' },
};

test('asks for the next step with what was done until a step is the last', async () => {
  const h = harness(
    [planned('a.open', { pursues: 'nextStep' }), planned('b.add', { pursues: 'correction' })],
    [],
    { describeResult: ({ capabilityId }) => `result of ${capabilityId}` },
  );
  await h.session.submit(GOAL);
  await settled();
  expect(h.received).toHaveLength(2);
  expect(h.received[1]).toMatchObject({
    text: GOAL.text,
    source: 'voice',
    context: { routeId: 'home' },
  });
  expect(h.trails()[1]).toEqual({
    goal: GOAL.text,
    steps: [
      {
        kind: 'action',
        capabilityId: 'a.open',
        summary: 'did a.open',
        outcome: 'done',
        result: 'result of a.open',
      },
    ],
  });
});

test('a plan without marks ends the goal', async () => {
  const h = harness([planned('a.open')]);
  await h.session.submit(GOAL);
  await settled();
  expect(h.received).toHaveLength(1);
});

test('hands a refused step back to be corrected, even when it was the last', async () => {
  const h = harness(
    [planned('a.open', { pursues: 'correction' })],
    [failing({ appCode: 'TABLE_CLOSED', code: 'EXECUTION_FAILED' })],
  );
  await h.session.submit(GOAL);
  await settled();
  expect(h.trails()[1]?.steps).toEqual([
    {
      kind: 'action',
      capabilityId: 'a.open',
      summary: 'did a.open',
      outcome: 'failed',
      code: 'EXECUTION_FAILED',
      appCode: 'TABLE_CLOSED',
    },
  ]);
});

test.each<[string, Partial<Failure>]>([
  ['the person declined', { stage: 'confirmation', code: 'CONFIRMATION_DECLINED' }],
  ['it may have been done', { code: 'EXECUTION_FAILED' }],
  ['the network failed', { code: 'EXECUTION_FAILED', retryable: true }],
  ['it was done but not shown', { stage: 'presentation', code: 'TARGET_NOT_FOUND' }],
  ['there were too many requests', { code: 'RATE_LIMITED', appCode: 'SLOW_DOWN' }],
])('stops when %s', async (_case, failure) => {
  const h = harness([planned('a.open', { pursues: 'nextStep' })], [failing(failure)]);
  await h.session.submit(GOAL);
  await settled();
  expect(h.received).toHaveLength(1);
});

test('stops at the step limit and says so', async () => {
  const exhausted: GoalTrail[] = [];
  const h = harness(
    Array.from({ length: 5 }, () => planned('a.open', { pursues: 'nextStep' })),
    [],
    { maxSteps: 3, onExhausted: (trail) => exhausted.push(trail) },
  );
  await h.session.submit(GOAL);
  await settled();
  expect(h.received).toHaveLength(3);
  expect(exhausted.map(({ steps }) => steps.length)).toEqual([3]);
});

test('the app can stop after a result', async () => {
  const h = harness([planned('a.open', { pursues: 'nextStep' })], [], {
    continuesAfter: () => false,
  });
  await h.session.submit(GOAL);
  await settled();
  expect(h.received).toHaveLength(1);
});

test('the next thing said answers the question that was asked', async () => {
  const h = harness([
    { status: 'replied', message: 'Which one?', expectsAnswer: true },
    { status: 'replied', message: 'Done', expectsAnswer: false },
  ]);
  await h.session.submit(GOAL);
  await h.session.submit({ text: 'the blue one', source: 'voice' });
  await h.session.submit({ text: 'something else', source: 'voice' });
  expect(h.trails()).toEqual([
    undefined,
    {
      goal: GOAL.text,
      steps: [{ kind: 'question', question: 'Which one?', answer: 'the blue one' }],
    },
    undefined,
  ]);
});

test.each(['cancel', 'reset'] as const)('%s forgets the question', async (end) => {
  const h = harness([{ status: 'replied', message: 'Which one?', expectsAnswer: true }]);
  await h.session.submit(GOAL);
  h.session[end]();
  await h.session.submit({ text: 'the blue one', source: 'voice' });
  expect(h.trails()[1]).toBeUndefined();
});

test('a clarified step keeps asking for confirmation and pursuing the goal', async () => {
  const h = harness([
    {
      status: 'incomplete',
      draft: { capabilityId: 'a.b', version: 1, input: {} },
      missing: [],
      confirm: true,
      pursues: 'nextStep',
    },
    planned('a.b'),
    planned('c.d'),
  ]);
  await h.session.submit(GOAL);
  await h.session.answer({ side: 'x' });
  await settled();
  expect(h.plans[1]).toMatchObject({ status: 'complete', confirm: true, pursues: 'nextStep' });
  expect(h.received).toHaveLength(3);
});
