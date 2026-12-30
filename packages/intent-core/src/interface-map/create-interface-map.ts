import { ANY_VALUE, IntentDefinitionError } from '../contracts/index.js';
import type { AnyDescriptor, AnyPlace, InterfaceMap, PlaceStep } from '../contracts/index.js';
import { createWordSearch } from '../primitives/index.js';
import { isCapabilityId } from '../registry/index.js';
import { closestPlace, destinationsOf } from './destinations.js';

export interface InterfaceMapConfig {
  readonly places: readonly AnyPlace[];
  readonly capabilities: readonly AnyDescriptor[];
  readonly ignoredWords?: readonly string[];
}

const NAME_WEIGHT = 3;
const CONTENT_WEIGHT = 2;
const PURPOSE_WEIGHT = 1;

const invalid = (subject: string): IntentDefinitionError =>
  new IntentDefinitionError('INVALID_PLACE', subject);

const byId = (places: readonly AnyPlace[]): ReadonlyMap<string, AnyPlace> => {
  const index = new Map<string, AnyPlace>();
  for (const place of places) {
    if (index.has(place.id)) {
      throw new IntentDefinitionError('DUPLICATE_ID', place.id);
    }
    index.set(place.id, place);
  }
  return index;
};

const trailIn = (index: ReadonlyMap<string, AnyPlace>, place: AnyPlace): readonly AnyPlace[] => {
  const trail: AnyPlace[] = [];
  for (let at: AnyPlace | undefined = place; at !== undefined;) {
    if (trail.includes(at)) {
      throw invalid(`${place.id} contains itself`);
    }
    trail.unshift(at);
    const parent: string | undefined = at.within;
    at = parent === undefined ? undefined : index.get(parent);
    if (parent !== undefined && at === undefined) {
      throw invalid(`${place.id} is within the unknown place ${parent}`);
    }
  }
  return trail;
};

const assertOpening = (place: AnyPlace, capabilityIds: ReadonlySet<string>): void => {
  const { opening, address, within } = place;
  switch (opening.by) {
    case 'address':
      if (address === undefined || Object.values(address.params ?? {}).includes(ANY_VALUE)) {
        throw invalid(`${place.id} opens by its address, so it needs one without ${ANY_VALUE}`);
      }
      return;
    case 'capability':
      if (!capabilityIds.has(opening.capabilityId)) {
        throw invalid(`${place.id} opens with the unknown capability ${opening.capabilityId}`);
      }
      return;
    case 'hand':
      if (within === undefined || opening.gesture.trim() === '') {
        throw invalid(`${place.id} opens by hand, so it needs a gesture and a place to do it from`);
      }
  }
};

const assertPlace = (place: AnyPlace, capabilityIds: ReadonlySet<string>): void => {
  if (!isCapabilityId(`place.${place.id}`) || place.title.trim() === '') {
    throw invalid(`${place.id} needs a dotted id and a title`);
  }
  if (place.roles.length === 0) {
    throw new IntentDefinitionError('INVALID_ROLES', place.id);
  }
  assertOpening(place, capabilityIds);
  for (const action of place.actions ?? []) {
    if (!capabilityIds.has(action)) {
      throw invalid(`${place.id} lists the unknown capability ${action}`);
    }
  }
};

const documentOf = (place: AnyPlace) => ({
  item: place,
  fields: [
    ...[place.title, ...(place.aliases ?? [])].map((text) => ({ text, weight: NAME_WEIGHT })),
    ...(place.holds ?? []).map((text) => ({ text, weight: CONTENT_WEIGHT })),
    { text: place.purpose, weight: PURPOSE_WEIGHT },
  ],
});

const stepOf = ({ id, title, opening }: AnyPlace): PlaceStep => ({ placeId: id, title, opening });

const opensOnItsOwn = ({ opening }: AnyPlace): boolean => opening.by !== 'hand';

export const createInterfaceMap = ({
  places,
  capabilities,
  ignoredWords = [],
}: InterfaceMapConfig): InterfaceMap => {
  const index = byId(places);
  const capabilityIds = new Set(capabilities.map(({ id }) => id));
  const trails = new Map(places.map((place) => [place.id, trailIn(index, place)]));
  for (const place of places) {
    assertPlace(place, capabilityIds);
  }
  const placements = capabilities.flatMap((descriptor) => {
    const declared = places
      .filter(({ actions }) => actions?.includes(descriptor.id))
      .flatMap((place) => descriptor.roles.map((role) => ({ role, place })));
    const reached = destinationsOf(descriptor).flatMap(({ role, destination }) => {
      const place = closestPlace(places, destination);
      return place === undefined ? [] : [{ role, place }];
    });
    return (declared.length > 0 ? declared : reached).map((placement) => ({
      ...placement,
      capabilityId: descriptor.id,
    }));
  });
  const wordSearch = createWordSearch(places.map(documentOf), { ignoredWords });
  const trailOf = (id: string): readonly AnyPlace[] => trails.get(id) ?? [];
  const placeAt: InterfaceMap['placeAt'] = (address) => closestPlace(places, address);
  return {
    places,
    get: (id) => index.get(id),
    visibleTo: (role) => places.filter(({ roles }) => roles.includes(role)),
    trailOf,
    placeAt,
    directionsTo(id, from) {
      const trail = trailOf(id);
      const here = from === undefined ? undefined : placeAt(from);
      const walked = here === undefined ? -1 : trail.indexOf(here);
      const start = Math.max(walked + 1, trail.findLastIndex(opensOnItsOwn));
      return trail.slice(start).map(stepOf);
    },
    actionsAt: (id, role) => [
      ...new Set(
        placements
          .filter(({ place, role: allowed }) => place.id === id && allowed === role)
          .map(({ capabilityId }) => capabilityId),
      ),
    ],
    placesOf: (capabilityId, role) => [
      ...new Set(
        placements
          .filter((placement) => placement.capabilityId === capabilityId && placement.role === role)
          .map(({ place }) => place),
      ),
    ],
    search: (query, { role, limit }) =>
      wordSearch.search(query, {
        ...(limit === undefined ? {} : { limit }),
        accepts: ({ roles }) => roles.includes(role),
      }),
  };
};
