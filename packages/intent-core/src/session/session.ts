import type {
  ActionLifecycle,
  ActionResult,
  Announcer,
  Answers,
  Clock,
  EffectResult,
  FailureCode,
  EventBus,
  ExecutablePlan,
  Failure,
  FailureMessages,
  Interpretation,
  InterpretationClient,
  InterpretationInput,
  InterpretationOrigin,
  InterpretRequest,
  IntentEvent,
  Outcome,
  Pipeline,
  SessionEvent,
  SessionState,
  UndoRegistry,
  Unregister,
} from '../contracts/index.js';
import type { ActionState } from '../action/index.js';
import { abortFailure } from '../primitives/index.js';
import { isCancellable, isTerminal, transition } from '../state/index.js';
import { answersFromText, mergeAnswers } from './answers.js';

export interface Command {
  readonly text: string;
  readonly source: 'text' | 'voice';
  readonly context?: InterpretRequest['context'];
}

export interface IntentSession {
  state(): SessionState;
  subscribe(listener: (state: SessionState) => void): Unregister;
  capture(mode: 'listening' | 'typing'): AbortSignal;
  submit(command: Command): Promise<SessionState>;
  answer(answers: Answers): Promise<SessionState>;
  answerByText(text: string): Promise<SessionState>;
  chooseCapability(capabilityId: string): Promise<SessionState>;
  cancel(): void;
  flush(): void;
  undo(planId: string): Promise<SessionState>;
  retry(): Promise<SessionState>;
  reset(): void;
}

export interface SessionDependencies<TPrincipal, TRole extends string> {
  readonly interpretation: InterpretationClient;
  readonly pipeline: Pipeline<ActionState<TPrincipal, TRole>, ActionResult>;
  readonly undo: UndoRegistry;
  readonly announcer: Announcer;
  readonly events: EventBus<IntentEvent>;
  readonly clock: Clock;
  readonly undoMs: number;
  readonly principal: () => TPrincipal;
  readonly activeRole: () => TRole;
  readonly locale: string;
  readonly failureMessages: FailureMessages;
  readonly failureMessage?: FailureMessageResolver;
}

interface Run<TRole extends string> {
  readonly controller: AbortController;
  readonly role: TRole;
  readonly command: Command;
  reveal: AbortController | undefined;
  last: SessionState;
  origin: InterpretationOrigin;
  answers: Answers;
  readonly flush: AbortController;
  holdsGraceWindow: boolean;
}

interface RetryablePlan<TRole extends string> {
  readonly run: Run<TRole>;
  readonly plan: ExecutablePlan;
}

type CompleteInterpretation = Extract<Interpretation, { status: 'complete' }>;

export type FailureMessageResolver = (failure: Failure) => string | undefined;

const interpreterUnavailable: Failure = {
  stage: 'interpretation',
  code: 'INTERPRETER_UNAVAILABLE',
  retryable: true,
};

const executionFailed: Failure = { stage: 'execution', code: 'EXECUTION_FAILED', retryable: false };

const abortedFailure: Failure = { stage: 'execution', code: 'ABORTED', retryable: true };

const idle: SessionState = { name: 'idle' };

const doNothing = (): void => undefined;

const holdsNewCommands = (state: SessionState): boolean =>
  (state.name === 'executing' && state.sent) ||
  state.name === 'presenting' ||
  state.name === 'undoing';

export function createIntentSession<TPrincipal, TRole extends string>(
  dependencies: SessionDependencies<TPrincipal, TRole>,
): IntentSession {
  const listeners = new Set<(state: SessionState) => void>();
  let current: SessionState = idle;
  let active: Run<TRole> | undefined;
  let running: Promise<void> | undefined;
  let queueTicket = 0;
  let droppedUpTo = 0;
  let undoAbort: AbortController | undefined;
  let retryable: RetryablePlan<TRole> | undefined;

  const send = (run: Run<TRole>, event: SessionEvent): void => {
    if (run !== active) {
      return;
    }
    const next = transition(current, event);
    if (next === current) {
      return;
    }
    const from = current.name;
    current = next;
    run.last = next;
    dependencies.events.emit({ type: 'session.transition', from, to: next.name });
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        continue;
      }
    }
  };

  const track = (work: Promise<void>): Promise<void> => {
    const tracked: Promise<void> = work.then(doNothing, doNothing).then(() => {
      if (running === tracked) {
        running = undefined;
      }
    });
    running = tracked;
    return tracked;
  };

  const notice = (code: FailureCode): void => {
    dependencies.announcer.announce(dependencies.failureMessages[code], 'polite');
  };

  const fail = (run: Run<TRole>, failure: Failure): void => {
    if (run !== active || isTerminal(current)) {
      return;
    }
    dependencies.announcer.announce(
      dependencies.failureMessage?.(failure) ?? dependencies.failureMessages[failure.code],
      'assertive',
    );
    send(run, { type: 'failure', failure });
  };

  const inGraceWindow = (run: Run<TRole> | undefined): boolean =>
    run !== undefined &&
    run === active &&
    run.holdsGraceWindow &&
    current.name === 'executing' &&
    !current.sent;

  const flushGraceWindow = (run: Run<TRole> | undefined): void => {
    if (run !== undefined && inGraceWindow(run)) {
      run.flush.abort();
    }
  };

  const cancelRun = (run: Run<TRole>): void => {
    if (run !== active) {
      return;
    }
    if (current.name === 'undoing') {
      undoAbort?.abort();
      return;
    }
    if (current.name === 'presenting') {
      run.reveal?.abort();
      return;
    }
    if (inGraceWindow(run)) {
      flushGraceWindow(run);
      return;
    }
    if (isCancellable(current)) {
      run.controller.abort();
      send(run, { type: 'cancel' });
    }
  };

  const roleChanged = (run: Run<TRole>): boolean => dependencies.activeRole() !== run.role;

  const cancelIfRoleChanged = (run: Run<TRole>): boolean => {
    if (!roleChanged(run)) {
      return false;
    }
    cancelRun(run);
    return true;
  };

  const guardRole = (run: Run<TRole>): void => {
    cancelIfRoleChanged(run);
    run.controller.signal.throwIfAborted();
  };

  const lifecycleOf = (run: Run<TRole>): ActionLifecycle => ({
    confirming(planId) {
      guardRole(run);
      send(run, { type: 'confirmation.requested', planId });
    },
    executing(planId, holdsGraceWindow) {
      guardRole(run);
      run.holdsGraceWindow = holdsGraceWindow;
      send(run, { type: 'execution.started', planId });
    },
    graceFlush() {
      return run.flush.signal;
    },
    sending(_planId, cancellableAfterSend) {
      guardRole(run);
      send(run, { type: 'execution.sent', cancellableAfterSend });
    },
    presenting() {
      const reveal = new AbortController();
      run.reveal = reveal;
      send(run, { type: 'presentation.started' });
      return AbortSignal.any([reveal.signal, run.controller.signal]);
    },
  });

  const planOf = (run: Run<TRole>, interpretation: CompleteInterpretation): ExecutablePlan => ({
    planId: interpretation.planId,
    draft: interpretation.draft,
    source: run.command.source,
    ...(run.command.source === 'voice' ? { heard: run.command.text } : {}),
    ...(interpretation.confirm === true ? { confirm: true } : {}),
  });

  const runAction = async (run: Run<TRole>, plan: ExecutablePlan): Promise<void> => {
    let outcome: Outcome<ActionResult>;
    try {
      outcome = await dependencies.pipeline.run(
        {
          plan,
          principal: dependencies.principal(),
          role: run.role,
          lifecycle: lifecycleOf(run),
        },
        { signal: run.controller.signal },
      );
    } catch {
      outcome = { ok: false, failure: executionFailed };
    }
    if (run !== active) {
      return;
    }
    if (outcome.ok) {
      send(run, { type: 'action.settled', result: outcome.value });
    } else if (!run.controller.signal.aborted) {
      retryable = outcome.failure.retryable ? { run, plan } : undefined;
      fail(run, outcome.failure);
    }
  };

  const handle = async (run: Run<TRole>, interpretation: Interpretation): Promise<void> => {
    if (interpretation.status === 'complete') {
      run.origin = interpretation.source;
      await track(runAction(run, planOf(run, interpretation)));
      return;
    }
    send(run, { type: 'interpretation.received', interpretation });
  };

  const interpret = async (run: Run<TRole>, input: InterpretationInput): Promise<void> => {
    let outcome: Outcome<Interpretation>;
    try {
      outcome = await dependencies.interpretation.interpret(input, {
        signal: run.controller.signal,
      });
    } catch {
      outcome = {
        ok: false,
        failure: run.controller.signal.aborted
          ? abortFailure('interpretation')
          : interpreterUnavailable,
      };
    }
    if (run !== active || run.controller.signal.aborted || cancelIfRoleChanged(run)) {
      return;
    }
    if (outcome.ok) {
      await handle(run, outcome.value);
    } else {
      fail(run, outcome.failure);
    }
  };

  const utteranceOf = (run: Run<TRole>, restrictTo?: string): InterpretationInput => ({
    kind: 'utterance',
    text: run.command.text,
    locale: dependencies.locale,
    source: run.command.source,
    context: run.command.context ?? {},
    ...(restrictTo === undefined ? {} : { restrictTo }),
  });

  const holdsNextCommand = (): boolean => holdsNewCommands(current) || inGraceWindow(active);

  const submit = async (command: Command): Promise<SessionState> => {
    retryable = undefined;
    queueTicket += 1;
    const ticket = queueTicket;
    await Promise.resolve();
    while (ticket > droppedUpTo && ticket === queueTicket && holdsNextCommand() && running) {
      if (current.name === 'presenting') {
        active?.reveal?.abort();
      }
      flushGraceWindow(active);
      await running;
    }
    if (ticket <= droppedUpTo) {
      return { name: 'cancelled' };
    }
    if (ticket !== queueTicket) {
      return current;
    }
    if (active) {
      if (current.name === 'capturing') {
        active.controller.abort();
      } else {
        cancelRun(active);
      }
    }
    const run: Run<TRole> = {
      controller: new AbortController(),
      role: dependencies.activeRole(),
      command,
      reveal: undefined,
      last: current,
      origin: 'interpreter',
      answers: {},
      flush: new AbortController(),
      holdsGraceWindow: false,
    };
    active = run;
    send(run, { type: 'capture.submitted' });
    await interpret(run, utteranceOf(run));
    return run.last;
  };

  const capture = (mode: 'listening' | 'typing'): AbortSignal => {
    if (active && current.name === 'capturing') {
      cancelRun(active);
    }
    const event: SessionEvent = { type: 'capture.started', mode };
    if (transition(current, event) === current) {
      return AbortSignal.abort();
    }
    const run = adoptIdleRun();
    send(run, event);
    return run.controller.signal;
  };

  const resume = async (
    answers: Answers | undefined,
    restrictTo: string | undefined,
  ): Promise<SessionState> => {
    const run = active;
    if (!run || current.name !== 'clarifying' || cancelIfRoleChanged(run)) {
      return current;
    }
    const { interpretation } = current;
    if (restrictTo !== undefined) {
      send(run, { type: 'answer.submitted' });
      await interpret(run, utteranceOf(run, restrictTo));
      return run.last;
    }
    if (!answers || !interpretation.draft) {
      return current;
    }
    run.answers = mergeAnswers(run.answers, answers);
    send(run, { type: 'answer.submitted' });
    await interpret(run, {
      kind: 'continuation',
      locale: dependencies.locale,
      source: run.command.source,
      continuation: { draft: interpretation.draft, answers: run.answers },
      origin: run.origin,
    });
    return run.last;
  };

  const attemptUndo = (planId: string, signal: AbortSignal): Promise<EffectResult<unknown>> =>
    new Promise((resolve) => {
      const abandon = (): void => resolve({ ok: false, failure: abortedFailure });
      if (signal.aborted) {
        abandon();
        return;
      }
      signal.addEventListener('abort', abandon, { once: true });
      dependencies.undo
        .undo(planId, { signal })
        .then(resolve, () => resolve({ ok: false, failure: executionFailed }))
        .finally(() => signal.removeEventListener('abort', abandon));
    });

  const runUndo = async (run: Run<TRole>, planId: string): Promise<void> => {
    const controller = new AbortController();
    undoAbort = controller;
    const signal = AbortSignal.any([
      controller.signal,
      dependencies.clock.timeout(dependencies.undoMs),
    ]);
    const result = await attemptUndo(planId, signal);
    if (undoAbort !== controller) {
      return;
    }
    undoAbort = undefined;
    controller.abort();
    if (result.ok) {
      send(run, { type: 'undo.finished' });
    } else {
      fail(run, result.failure);
    }
  };

  const isUndoing = (): boolean => current.name === 'undoing';

  const adoptIdleRun = (): Run<TRole> => {
    const run: Run<TRole> = {
      controller: new AbortController(),
      role: dependencies.activeRole(),
      command: { text: '', source: 'text' },
      reveal: undefined,
      last: current,
      origin: 'interpreter',
      answers: {},
      flush: new AbortController(),
      holdsGraceWindow: false,
    };
    active = run;
    return run;
  };

  const undo = async (planId: string): Promise<SessionState> => {
    retryable = undefined;
    const run = active ?? adoptIdleRun();
    if (current.name === 'executing' && current.planId === planId) {
      await dependencies.undo
        .undo(planId, { signal: run.controller.signal })
        .then(doNothing, doNothing);
      await running;
      return current;
    }
    if (isUndoing()) {
      notice('NOT_AVAILABLE');
      return current;
    }
    send(run, { type: 'undo.started', planId });
    if (!isUndoing()) {
      notice('NOT_AVAILABLE');
      return current;
    }
    await track(runUndo(run, planId));
    return current;
  };

  const canRetry = (pending: RetryablePlan<TRole> | undefined): pending is RetryablePlan<TRole> =>
    pending !== undefined &&
    pending.run === active &&
    current.name === 'failed' &&
    !roleChanged(pending.run);

  const retry = async (): Promise<SessionState> => {
    const pending = retryable;
    if (!canRetry(pending)) {
      notice('NOT_AVAILABLE');
      return current;
    }
    retryable = undefined;
    const run: Run<TRole> = {
      ...pending.run,
      controller: new AbortController(),
      reveal: undefined,
      last: current,
      flush: new AbortController(),
      holdsGraceWindow: false,
    };
    active = run;
    send(run, { type: 'retry.started', planId: pending.plan.planId });
    await track(runAction(run, pending.plan));
    return run.last;
  };

  return {
    state: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    capture,
    submit,
    answer: (answers) => resume(answers, undefined),
    answerByText(text) {
      const answers =
        current.name === 'clarifying' ? answersFromText(current.interpretation, text) : undefined;
      return answers ? resume(answers, undefined) : Promise.resolve(current);
    },
    chooseCapability(capabilityId) {
      const ambiguous =
        current.name === 'clarifying' && current.interpretation.status === 'ambiguous';
      return ambiguous ? resume(undefined, capabilityId) : Promise.resolve(current);
    },
    cancel() {
      droppedUpTo = queueTicket;
      if (active) {
        cancelRun(active);
      }
    },
    flush() {
      flushGraceWindow(active);
    },
    undo,
    retry,
    reset() {
      retryable = undefined;
      const run = active;
      droppedUpTo = queueTicket;
      if (run) {
        if (current.name === 'undoing') {
          undoAbort?.abort();
          undoAbort = undefined;
        } else {
          cancelRun(run);
        }
        send(run, { type: 'reset' });
      }
    },
  };
}
