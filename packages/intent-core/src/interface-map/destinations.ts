import { ANY_VALUE } from '../contracts/index.js';
import type { AnyDescriptor, AnyPlace, CurrentAddress, Destination } from '../contracts/index.js';
import { templateReferences } from '../primitives/index.js';

export interface PlacedDestination {
  readonly role: string;
  readonly destination: Destination<string>;
}

export const destinationsOf = (descriptor: AnyDescriptor): readonly PlacedDestination[] => {
  const rule = descriptor.destination;
  return rule === undefined
    ? []
    : descriptor.roles.map((role) => ({
        role,
        destination: rule.byRole?.[role] ?? rule.default,
      }));
};

const isTemplate = (value: string): boolean => templateReferences(value).length > 0;

const matchesParam = (wanted: string, actual: string | undefined): boolean =>
  actual !== undefined && (wanted === ANY_VALUE || wanted === actual || isTemplate(actual));

const matchScore = (place: AnyPlace, address: CurrentAddress): number | undefined => {
  if (place.address?.routeId !== address.routeId) {
    return undefined;
  }
  const params = Object.entries(place.address.params ?? {});
  return params.every(([name, wanted]) => matchesParam(wanted, address.params?.[name]))
    ? params.length
    : undefined;
};

export const closestPlace = (
  places: readonly AnyPlace[],
  address: CurrentAddress,
): AnyPlace | undefined =>
  places.reduce<{ readonly place: AnyPlace; readonly score: number } | undefined>((best, place) => {
    const score = matchScore(place, address);
    return score === undefined || (best !== undefined && best.score >= score)
      ? best
      : { place, score };
  }, undefined)?.place;
