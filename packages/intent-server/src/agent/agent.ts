import {
  createWordSearch,
  parsePath,
  requiresConfirmation,
  systemClock,
} from '@jcsoftdev/intent-core';
import type {
  AnyDescriptor,
  Clock,
  CurrentAddress,
  EntityResolver,
  Failure,
  GoalStep,
  GoalTrail,
  InterfaceMap,
  Interpretation,
  InterpretationInput,
  Outcome,
  PrincipalRoles,
  PursuitMarks,
} from '@jcsoftdev/intent-core';
import type { CatalogEntry, ServerCatalogView } from '../catalog/server-catalog.js';
import type { InterpretationService } from '../service.js';
import type {
  AgentExchange,
  AgentModel,
  AgentModelRequest,
  AgentMove,
  AgentObservation,
  Clarifiable,
} from './moves.js';
import {
  actionView,
  candidateViews,
  missingViews,
  optionView,
  optionViews,
  pathOf,
  placeView,
  plainLine,
  stepView,
} from './views.js';

export interface AgentLimits {
  readonly moves: number;
  readonly steps: number;
  readonly totalMs: number;
}

export const DEFAULT_AGENT_LIMITS: AgentLimits = { moves: 8, steps: 6, totalMs: 15_000 };

export type Utterance = Extract<InterpretationInput, { kind: 'utterance' }>;
export type CompletePlan = Extract<Interpretation, { status: 'complete' }>;

export interface IntentAgentConfig<TPrincipal, TRole extends string> {
  readonly service: Pick<InterpretationService<TPrincipal>, 'interpret' | 'catalogFor'>;
  readonly map: InterfaceMap;
  readonly capabilities?: readonly AnyDescriptor[];
  readonly model: AgentModel;
  readonly rolesOf: (principal: TPrincipal) => PrincipalRoles<TRole>;
  readonly lookUps?: readonly EntityResolver<TPrincipal>[];
  readonly privateEntities?: readonly string[];
  readonly unsaidInputs?: ReadonlyMap<string, readonly string[]>;
  readonly review?: (
    principal: TPrincipal,
    plan: CompletePlan,
    utterance: Utterance,
  ) => string | undefined | Promise<string | undefined>;
  readonly limits?: Partial<AgentLimits>;
  readonly ignoredWords?: readonly string[];
  readonly clock?: Clock;
  readonly onMove?: (exchange: AgentExchange) => void;
}

export interface IntentAgent<TPrincipal> {
  pursue(
    principal: TPrincipal,
    utterance: Utterance,
    options: { signal: AbortSignal },
  ): Promise<Outcome<Interpretation>>;
}

type MoveOutcome =
  | { readonly settled: Outcome<Interpretation> }
  | { readonly observation: AgentObservation; readonly pending?: Clarifiable };

const ACTIONS_SHOWN = 12;
const PLACES_SHOWN = 4;
const REPEATS_ALLOWED = 2;
const ALIAS_WEIGHT = 1.5;
const EXAMPLE_WEIGHT = 1.2;
const PATTERN_WEIGHT = 1;
const PLACE_WEIGHT = 0.4;
const DESCRIPTION_WEIGHT = 0.2;
const SLOT = /\{[^}]*\}/g;
const RESERVED_SHOWN = 2;

const NOTHING: Interpretation = { status: 'unsupported', suggestions: [] };

const unavailable: Failure = {
  stage: 'interpretation',
  code: 'INTERPRETER_UNAVAILABLE',
  retryable: true,
};
const timedOut: Failure = { stage: 'interpretation', code: 'INTERPRETER_TIMEOUT', retryable: true };

const settledAs = (value: Interpretation): MoveOutcome => ({ settled: { ok: true, value } });

const actionSearchOf = <TItem>(
  items: readonly TItem[],
  descriptorOf: (item: TItem) => AnyDescriptor,
  map: InterfaceMap,
  role: string,
  ignoredWords: readonly string[],
) =>
  createWordSearch(
    items.map((item) => {
      const descriptor = descriptorOf(item);
      return {
        item,
        fields: [
          ...descriptor.aliases.map((text) => ({ text, weight: ALIAS_WEIGHT })),
          ...descriptor.examples.map((text) => ({ text, weight: EXAMPLE_WEIGHT })),
          ...map
            .placesOf(descriptor.id, role)
            .map((place) => ({ text: pathOf(map, place), weight: PLACE_WEIGHT })),
          { text: descriptor.description, weight: DESCRIPTION_WEIGHT },
          ...descriptor.patterns.map((pattern) => ({
            text: pattern.replace(SLOT, ' '),
            weight: PATTERN_WEIGHT,
          })),
        ],
      };
    }),
    { ignoredWords },
  );

const wasAlreadyDone = (
  trail: GoalTrail | undefined,
  entry: CatalogEntry,
  plan: CompletePlan,
): boolean =>
  entry.descriptor.risk !== 'read' &&
  (trail?.steps ?? []).some(
    (step) =>
      step.kind === 'action' &&
      step.outcome === 'done' &&
      step.capabilityId === entry.descriptor.id &&
      step.summary === plan.summary,
  );

const addressOf = ({ context }: Utterance): CurrentAddress | undefined =>
  context.routeId === undefined
    ? undefined
    : {
        routeId: context.routeId,
        ...(context.params === undefined ? {} : { params: context.params }),
      };

const WILDCARD_SEGMENT = '[]';

const matchesPath = (declared: string, concrete: string): boolean => {
  const expected = parsePath(declared);
  const actual = parsePath(concrete);
  return (
    expected.length <= actual.length &&
    expected.every((segment, at) => segment === WILDCARD_SEGMENT || segment === actual[at])
  );
};

const pathOfChoice = ({
  candidates: [first],
}: Extract<Clarifiable, { status: 'ambiguous' }>): { readonly path?: string } =>
  first?.kind === 'entity' ? { path: first.path } : {};

const isPrivatePathOf =
  (entry: CatalogEntry, privateEntities: ReadonlySet<string>) =>
  (path: string): boolean =>
    entry.descriptor.entities.some(
      (mention) => privateEntities.has(mention.entity) && matchesPath(mention.path, path),
    );

const marksFor = (entry: CatalogEntry, isLast: boolean): PursuitMarks => ({
  ...(requiresConfirmation(entry.descriptor, 'voice') ? { confirm: true } : {}),
  pursues: isLast ? 'correction' : 'nextStep',
});

export const createIntentAgent = <TPrincipal, TRole extends string>(
  config: IntentAgentConfig<TPrincipal, TRole>,
): IntentAgent<TPrincipal> => {
  const limits = { ...DEFAULT_AGENT_LIMITS, ...config.limits };
  const clock = config.clock ?? systemClock;
  const { map, model, service, ignoredWords = [] } = config;
  const privateEntities = new Set(config.privateEntities ?? []);
  const offered = (config.capabilities ?? []).filter(({ agent }) => agent !== 'never');
  const lookUps = new Map(
    (config.lookUps ?? [])
      .filter(({ entity }) => !privateEntities.has(entity))
      .map((resolver) => [resolver.entity, resolver]),
  );

  const namesSomethingPrivate = (step: GoalStep, view: ServerCatalogView): boolean =>
    step.kind === 'action' &&
    (view
      .get(step.capabilityId)
      ?.descriptor.entities.some(({ entity }) => privateEntities.has(entity)) ??
      false);

  const evaluate = async (
    principal: TPrincipal,
    utterance: Utterance,
    view: ServerCatalogView,
    move: Extract<AgentMove, { tool: 'act' }>,
    signal: AbortSignal,
  ): Promise<MoveOutcome> => {
    const entry = view.get(move.capabilityId);
    if (entry === undefined) {
      return { observation: { result: 'rejected', code: 'CAPABILITY_NOT_FOUND' } };
    }
    const { id: capabilityId, version } = entry.descriptor;
    const outcome = await service.interpret(
      principal,
      {
        kind: 'continuation',
        locale: utterance.locale,
        source: utterance.source,
        continuation: { draft: { capabilityId, version, input: move.input }, answers: {} },
        origin: 'interpreter',
      },
      { signal },
    );
    if (!outcome.ok) {
      return outcome.failure.retryable
        ? { settled: outcome }
        : { observation: { result: 'rejected', code: outcome.failure.code } };
    }
    const { value } = outcome;
    const marks = marksFor(entry, move.isLast);
    const isPrivatePath = isPrivatePathOf(entry, privateEntities);
    switch (value.status) {
      case 'complete': {
        if (wasAlreadyDone(utterance.context.trail, entry, value)) {
          return { observation: { result: 'alreadyDone' } };
        }
        const refusal = await config.review?.(principal, value, utterance);
        return refusal === undefined
          ? settledAs({ ...value, ...marks })
          : { observation: { result: 'refused', reason: refusal } };
      }
      case 'incomplete':
        return {
          observation: { result: 'missing', fields: missingViews(value, isPrivatePath) },
          pending: { ...value, ...marks },
        };
      case 'ambiguous':
        return {
          observation: {
            result: 'choices',
            options: candidateViews(value, isPrivatePath),
            ...pathOfChoice(value),
            ...(value.noneMatches === undefined ? {} : { noneMatches: value.noneMatches }),
          },
          pending: { ...value, ...marks },
        };
      case 'replied':
      case 'unsupported':
        return { observation: { result: 'rejected', code: 'CAPABILITY_NOT_FOUND' } };
    }
  };

  const lookUp = async (
    principal: TPrincipal,
    { entity, text }: Extract<AgentMove, { tool: 'lookUp' }>,
    signal: AbortSignal,
  ): Promise<AgentObservation> => {
    const resolver = lookUps.get(entity);
    if (resolver === undefined) {
      return { result: 'refused', reason: `unknown entity ${plainLine(entity)}` };
    }
    const resolution = await resolver.resolve(
      principal,
      { text, hints: {}, scope: 'any' },
      { signal },
    );
    switch (resolution.status) {
      case 'found':
        return { result: 'found', option: optionView(resolution) };
      case 'choices':
        return { result: 'choices', options: optionViews(resolution.options) };
      case 'notFound':
        return { result: 'notFound', nearest: optionViews(resolution.nearest) };
    }
  };

  const pursueWithin = async (
    principal: TPrincipal,
    utterance: Utterance,
    signal: AbortSignal,
    remember: (pending: Clarifiable) => void,
  ): Promise<Outcome<Interpretation> | undefined> => {
    const role = config.rolesOf(principal).active;
    const view = service.catalogFor(principal);
    const actions = actionSearchOf(
      view.entries,
      ({ descriptor }) => descriptor,
      map,
      role,
      ignoredWords,
    );
    const everyAction = actionSearchOf(
      offered,
      (descriptor) => descriptor,
      map,
      role,
      ignoredWords,
    );
    const from = addressOf(utterance);
    const here = from === undefined ? undefined : map.placeAt(from);
    const goal = utterance.context.trail?.goal ?? utterance.text;
    const steps = (utterance.context.trail?.steps ?? []).map((step) =>
      stepView(step, namesSomethingPrivate(step, view)),
    );
    let pending: Clarifiable | undefined;

    const usedSoFar = view.entries.filter(({ descriptor }) =>
      steps.some((step) => step.kind === 'action' && step.capabilityId === descriptor.id),
    );
    const actionsFor = (query: string, known: readonly CatalogEntry[] = []): AgentObservation => {
      const found = actions.search(query, { limit: ACTIONS_SHOWN });
      const closest = everyAction.search(query, { limit: RESERVED_SHOWN });
      const firstAllowed = closest.findIndex(({ roles }) => roles.includes(role));
      const reserved = firstAllowed === -1 ? closest : closest.slice(0, firstAllowed);
      return {
        result: 'actions',
        actions: [...new Set([...found, ...known])].map((entry) =>
          actionView(entry, map, role, config.unsaidInputs?.get(entry.descriptor.id)),
        ),
        ...(reserved.length === 0
          ? {}
          : { notForThisRole: reserved.map(({ description }) => description) }),
      };
    };

    const perform = async (move: AgentMove): Promise<MoveOutcome> => {
      switch (move.tool) {
        case 'findAction':
          return { observation: actionsFor(move.query) };
        case 'findPlace':
          return {
            observation: {
              result: 'places',
              places: map
                .search(move.query, { role, limit: PLACES_SHOWN })
                .map((place) => placeView(place, map, role, from)),
            },
          };
        case 'lookUp':
          return { observation: await lookUp(principal, move, signal) };
        case 'act':
          return evaluate(principal, utterance, view, move, signal);
        case 'letThemChoose':
          return pending === undefined
            ? { observation: { result: 'nothingToChoose' } }
            : settledAs(pending);
        case 'ask':
          return settledAs({
            status: 'replied',
            message: plainLine(move.question, Infinity),
            expectsAnswer: true,
            ...(move.options === undefined ? {} : { options: move.options }),
          });
        case 'finish':
          return settledAs({
            status: 'replied',
            message: plainLine(move.message, Infinity),
            expectsAnswer: false,
          });
      }
    };

    const exchanges: AgentExchange[] = [
      { move: { tool: 'findAction', query: goal }, observation: actionsFor(goal, usedSoFar) },
    ];
    const record = (exchange: AgentExchange): void => {
      exchanges.push(exchange);
      config.onMove?.(exchange);
    };
    const made = new Map<string, number>();

    for (let movesLeft = limits.moves; movesLeft > 0; movesLeft -= 1) {
      const request: AgentModelRequest = {
        goal,
        locale: utterance.locale,
        source: utterance.source,
        ...(here === undefined ? {} : { here: placeView(here, map, role, from) }),
        ...(utterance.context.selected === undefined
          ? {}
          : { selected: utterance.context.selected.entity }),
        steps,
        entities: [...lookUps.keys()],
        exchanges: [...exchanges],
        movesLeft,
      };
      const move = await model.next(request, { signal });
      signal.throwIfAborted();
      if (move === undefined || move.tool === 'unreadable') {
        const reason = move?.reason;
        record({
          move: { tool: 'unreadable' },
          observation: {
            result: 'unreadableMove',
            ...(reason === undefined ? {} : { reason }),
          },
        });
        continue;
      }
      const signature = JSON.stringify(move);
      const repeats = made.get(signature) ?? 0;
      made.set(signature, repeats + 1);
      if (repeats >= REPEATS_ALLOWED) {
        return undefined;
      }
      if (repeats > 0) {
        record({ move, observation: { result: 'repeated' } });
        continue;
      }
      const result = await perform(move);
      if ('settled' in result) {
        return result.settled;
      }
      if (result.pending !== undefined) {
        pending = result.pending;
        remember(pending);
      }
      record({ move, observation: result.observation });
    }
    return undefined;
  };

  return {
    async pursue(principal, utterance, options) {
      if ((utterance.context.trail?.steps.length ?? 0) >= limits.steps) {
        return { ok: true, value: NOTHING };
      }
      const deadline = clock.timeout(limits.totalMs);
      const signal = AbortSignal.any([options.signal, deadline]);
      let pending: Clarifiable | undefined;
      try {
        const settled = await pursueWithin(principal, utterance, signal, (latest) => {
          pending = latest;
        });
        return settled ?? { ok: true, value: pending ?? NOTHING };
      } catch (error) {
        if (options.signal.aborted) {
          throw error;
        }
        if (pending !== undefined) {
          return { ok: true, value: pending };
        }
        return { ok: false, failure: deadline.aborted ? timedOut : unavailable };
      }
    },
  };
};
