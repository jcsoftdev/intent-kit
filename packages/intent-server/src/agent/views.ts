import { requiresConfirmation } from '@jcsoftdev/intent-core';
import type {
  AnyPlace,
  ClosedOption,
  CurrentAddress,
  GoalStep,
  InterfaceMap,
  PlaceStep,
} from '@jcsoftdev/intent-core';
import type { CatalogEntry } from '../catalog/server-catalog.js';
import { describeInput } from './describe-input.js';
import type {
  ActionView,
  Clarifiable,
  DirectionView,
  MissingView,
  OptionView,
  PlaceView,
} from './moves.js';

const EXAMPLES_SHOWN = 3;
const OPTIONS_SHOWN = 12;
const LABEL_LENGTH = 120;
const STEP_TEXT_LENGTH = 300;
const PATH_SEPARATOR = ' › ';
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

export const plainLine = (text: string, length = LABEL_LENGTH): string =>
  text.replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim().slice(0, length);

export const pathOf = (map: InterfaceMap, place: AnyPlace): string =>
  map
    .trailOf(place.id)
    .map(({ title }) => title)
    .join(PATH_SEPARATOR);

export const actionView = (
  entry: CatalogEntry,
  map: InterfaceMap,
  role: string,
  unsaid: readonly string[] = [],
): ActionView => {
  const { descriptor, manifest } = entry;
  return {
    id: descriptor.id,
    description: descriptor.description,
    examples: descriptor.examples.slice(0, EXAMPLES_SHOWN),
    inputJsonSchema: manifest.inputJsonSchema,
    takes: describeInput(manifest.inputJsonSchema, descriptor, unsaid),
    records: descriptor.entities.map(({ path, entity }) => ({ path, entity })),
    changesData: descriptor.risk !== 'read',
    asksFirst: requiresConfirmation(descriptor, 'voice'),
    foundAt: map.placesOf(descriptor.id, role).map((place) => pathOf(map, place)),
  };
};

const directionView = ({ title, opening }: PlaceStep): DirectionView => {
  switch (opening.by) {
    case 'address':
      return { title, by: 'address' };
    case 'capability':
      return { title, by: 'capability', capabilityId: opening.capabilityId };
    case 'hand':
      return { title, by: 'hand', gesture: opening.gesture };
  }
};

export const placeView = (
  place: AnyPlace,
  map: InterfaceMap,
  role: string,
  from: CurrentAddress | undefined,
): PlaceView => ({
  title: place.title,
  kind: place.kind,
  path: pathOf(map, place),
  purpose: place.purpose,
  holds: place.holds ?? [],
  directions: map.directionsTo(place.id, from).map(directionView),
  actions: map.actionsAt(place.id, role),
});

export const optionView = ({ label, detail }: ClosedOption): OptionView => ({
  label: plainLine(label),
  ...(detail === undefined ? {} : { detail: plainLine(detail) }),
});

export const optionViews = (options: readonly ClosedOption[]): readonly OptionView[] =>
  options.slice(0, OPTIONS_SHOWN).map(optionView);

export type IsPrivatePath = (path: string) => boolean;

export const PRIVATE_OPTION: OptionView = { label: '[private]' };

const maskedViews = (
  options: readonly ClosedOption[],
  isPrivate: boolean,
): readonly OptionView[] =>
  isPrivate ? options.slice(0, OPTIONS_SHOWN).map(() => PRIVATE_OPTION) : optionViews(options);

export const missingViews = (
  value: Extract<Clarifiable, { status: 'incomplete' }>,
  isPrivatePath: IsPrivatePath,
): readonly MissingView[] =>
  value.missing.map(({ path, prompt, options }) => ({
    path,
    prompt: plainLine(prompt),
    options: maskedViews(options ?? [], isPrivatePath(path)),
  }));

export const candidateViews = (
  value: Extract<Clarifiable, { status: 'ambiguous' }>,
  isPrivatePath: IsPrivatePath,
): readonly OptionView[] =>
  value.candidates
    .slice(0, OPTIONS_SHOWN)
    .map((candidate) =>
      candidate.kind === 'entity'
        ? isPrivatePath(candidate.path)
          ? PRIVATE_OPTION
          : optionView(candidate.option)
        : optionView({ id: candidate.capabilityId, label: candidate.label }),
    );

const actionStepView = (
  step: Extract<GoalStep, { kind: 'action' }>,
  isPrivate: boolean,
): GoalStep => {
  const { summary, result, ...outcome } = step;
  return {
    ...outcome,
    ...(summary === undefined || isPrivate
      ? {}
      : { summary: plainLine(summary, STEP_TEXT_LENGTH) }),
    ...(result === undefined || isPrivate ? {} : { result: plainLine(result, STEP_TEXT_LENGTH) }),
  };
};

export const stepView = (step: GoalStep, isPrivate: boolean): GoalStep =>
  step.kind === 'question'
    ? {
        kind: 'question',
        question: plainLine(step.question, STEP_TEXT_LENGTH),
        answer: plainLine(step.answer, STEP_TEXT_LENGTH),
      }
    : actionStepView(step, isPrivate);
