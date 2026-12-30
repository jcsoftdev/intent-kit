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

export const actionView = (entry: CatalogEntry, map: InterfaceMap, role: string): ActionView => {
  const { descriptor, manifest } = entry;
  return {
    id: descriptor.id,
    description: descriptor.description,
    examples: descriptor.examples.slice(0, EXAMPLES_SHOWN),
    inputJsonSchema: manifest.inputJsonSchema,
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

export const missingViews = (
  value: Extract<Clarifiable, { status: 'incomplete' }>,
): readonly MissingView[] =>
  value.missing.map(({ path, prompt, options }) => ({
    path,
    prompt: plainLine(prompt),
    options: optionViews(options ?? []),
  }));

export const candidateViews = (
  value: Extract<Clarifiable, { status: 'ambiguous' }>,
): readonly OptionView[] =>
  optionViews(
    value.candidates.map((candidate) =>
      candidate.kind === 'entity'
        ? candidate.option
        : { id: candidate.capabilityId, label: candidate.label },
    ),
  );

export const stepView = (step: GoalStep): GoalStep =>
  step.kind === 'question'
    ? {
        kind: 'question',
        question: plainLine(step.question, STEP_TEXT_LENGTH),
        answer: plainLine(step.answer, STEP_TEXT_LENGTH),
      }
    : {
        ...step,
        ...(step.summary === undefined
          ? {}
          : { summary: plainLine(step.summary, STEP_TEXT_LENGTH) }),
        ...(step.result === undefined ? {} : { result: plainLine(step.result, STEP_TEXT_LENGTH) }),
      };
