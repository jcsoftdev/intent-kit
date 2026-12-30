import type { GoalStep, JsonValue } from '@jcsoftdev/intent-core';
import type {
  ActionView,
  AgentExchange,
  AgentModelRequest,
  AgentObservation,
  DirectionView,
  OptionView,
  PlaceView,
  UnreadableMove,
  AgentMove,
} from './moves.js';

export interface RenderOptions {
  readonly clean?: (text: string) => string;
  readonly cleanGoal?: (text: string) => string;
  readonly facts?: Readonly<Record<string, string>>;
}

const NOTHING = 'nothing';
const LIST = ', ';

const quoted = (text: string): string => JSON.stringify(text);

const actionLine = ({ id, takes, description }: ActionView): string =>
  `- ${id}(${takes}) ${description}`;

const wayOf = (directions: readonly DirectionView[]): string => {
  const byHand = directions.flatMap(({ gesture }) => (gesture === undefined ? [] : [gesture]));
  const using = directions.flatMap(({ capabilityId }) =>
    capabilityId === undefined ? [] : [capabilityId],
  );
  return [
    ...(using.length === 0 ? [] : [`opens with ${using.join(LIST)}`]),
    ...(byHand.length === 0 ? [] : [`by hand: ${byHand.join('; ')}`]),
  ].join('. ');
};

const placeLine = ({ path, purpose, holds, directions, actions }: PlaceView): string =>
  [
    `- ${quoted(path)} ${purpose}`,
    ...(holds.length === 0 ? [] : [`has ${holds.join(LIST)}`]),
    ...[wayOf(directions)].filter((way) => way !== ''),
    ...(actions.length === 0 ? [] : [`actions ${actions.join(LIST)}`]),
  ].join('. ');

const optionText = ({ label, detail }: OptionView): string =>
  detail === undefined ? label : `${label} (${detail})`;

const optionList = (options: readonly OptionView[]): string =>
  options.length === 0 ? NOTHING : options.map(optionText).join(' | ');

interface Seen {
  readonly actions: Set<string>;
  readonly places: Set<string>;
}

const newAndKnown = <TItem>(
  items: readonly TItem[],
  keyOf: (item: TItem) => string,
  seen: Set<string>,
  lineOf: (item: TItem) => string,
): readonly string[] => {
  const known = items.filter((item) => seen.has(keyOf(item))).map(keyOf);
  const fresh = items.filter((item) => !seen.has(keyOf(item)));
  fresh.forEach((item) => seen.add(keyOf(item)));
  return [
    ...fresh.map(lineOf),
    ...(known.length === 0 ? [] : [`- shown above: ${known.join(LIST)}`]),
    ...(items.length === 0 ? [`- ${NOTHING}`] : []),
  ];
};

const observationText = (observation: AgentObservation, seen: Seen): string => {
  switch (observation.result) {
    case 'actions':
      return [
        'actions:',
        ...newAndKnown(observation.actions, ({ id }) => id, seen.actions, actionLine),
        ...(observation.notForThisRole === undefined
          ? []
          : [`not for this role: ${observation.notForThisRole.join(' / ')}`]),
      ].join('\n');
    case 'places':
      return [
        'places:',
        ...newAndKnown(observation.places, ({ path }) => path, seen.places, placeLine),
      ].join('\n');
    case 'found':
      return `found: ${optionText(observation.option)}`;
    case 'choices':
      return [
        observation.noneMatches === true ? 'none matches, the nearest' : 'choices',
        ...(observation.path === undefined ? [] : [` for ${observation.path}`]),
        `: ${optionList(observation.options)}`,
      ].join('');
    case 'notFound':
      return `not found, the nearest: ${optionList(observation.nearest)}`;
    case 'missing':
      return `missing: ${observation.fields
        .map(
          ({ path, prompt, options }) =>
            `${path} ${quoted(prompt)}${options.length === 0 ? '' : ` ${optionList(options)}`}`,
        )
        .join('; ')}`;
    case 'refused':
      return `refused: ${observation.reason}`;
    case 'rejected':
      return `rejected: ${observation.code}`;
    case 'unreadableMove':
      return `unreadable move${observation.reason === undefined ? '' : `: ${observation.reason}`}`;
    case 'alreadyDone':
      return 'already done';
    case 'repeated':
      return 'the same move again';
    case 'nothingToChoose':
      return 'nothing to choose yet';
  }
};

const moveText = (move: AgentMove | UnreadableMove): string => {
  const { tool, ...given } = move;
  const values: readonly JsonValue[] = Object.values(given);
  return [tool, ...values.map((value) => JSON.stringify(value))].join(' ');
};

const stepText = (step: GoalStep): string =>
  step.kind === 'question'
    ? `asked ${quoted(step.question)}, they answered ${quoted(step.answer)}`
    : [
        `${step.outcome} ${step.capabilityId}`,
        ...(step.summary === undefined ? [] : [quoted(step.summary)]),
        ...(step.result === undefined ? [] : [`result ${quoted(step.result)}`]),
        ...(step.code === undefined ? [] : [step.code]),
      ].join(' ');

export const renderAgentRequest = (
  request: AgentModelRequest,
  { clean = (text) => text, cleanGoal = clean, facts = {} }: RenderOptions = {},
): string => {
  const seen: Seen = { actions: new Set(), places: new Set() };
  const [first, ...others] = request.exchanges;
  const exchangeText = ({ move, observation }: AgentExchange): string =>
    `> ${moveText(move)}\n${observationText(observation, seen)}`;
  const context = [
    ...Object.entries(facts).map(([name, value]) => `${name}: ${value}`),
    ...(first === undefined ? [] : [observationText(first.observation, seen)]),
    ...(request.here === undefined ? [] : [`here: ${request.here.path}`]),
    ...(request.selected === undefined ? [] : [`selected: ${request.selected}`]),
    ...request.steps.map((step) => `step: ${stepText(step)}`),
    ...others.map(exchangeText),
    `moves left: ${request.movesLeft}`,
  ];
  return [
    `goal: ${quoted(cleanGoal(request.goal))}`,
    ...context.join('\n').split('\n').map(clean),
  ].join('\n');
};
