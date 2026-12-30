export const PLACE_KINDS = ['screen', 'section', 'tab', 'dialog', 'list', 'control'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const ANY_VALUE = '*';

export interface PlaceAddress<TRouteId extends string = string> {
  readonly routeId: TRouteId;
  readonly params?: Readonly<Record<string, string>>;
}

export type PlaceOpening =
  | { readonly by: 'address' }
  | { readonly by: 'capability'; readonly capabilityId: string }
  | { readonly by: 'hand'; readonly gesture: string };

export interface PlaceDefinition<
  TRole extends string = string,
  TRouteId extends string = string,
  TId extends string = string,
> {
  readonly id: TId;
  readonly kind: PlaceKind;
  readonly title: string;
  readonly purpose: string;
  readonly aliases?: readonly string[];
  readonly holds?: readonly string[];
  readonly within?: string;
  readonly address?: PlaceAddress<TRouteId>;
  readonly opening: PlaceOpening;
  readonly actions?: readonly string[];
  readonly roles: readonly TRole[];
}

export type AnyPlace = PlaceDefinition<string, string>;

export interface CurrentAddress {
  readonly routeId: string;
  readonly params?: Readonly<Record<string, string>>;
}

export interface PlaceStep {
  readonly placeId: string;
  readonly title: string;
  readonly opening: PlaceOpening;
}

export interface InterfaceMap {
  readonly places: readonly AnyPlace[];
  get(id: string): AnyPlace | undefined;
  visibleTo(role: string): readonly AnyPlace[];
  trailOf(id: string): readonly AnyPlace[];
  directionsTo(id: string, from?: CurrentAddress): readonly PlaceStep[];
  placeAt(address: CurrentAddress): AnyPlace | undefined;
  actionsAt(id: string, role: string): readonly string[];
  placesOf(capabilityId: string, role: string): readonly AnyPlace[];
  search(
    query: string,
    options: { readonly role: string; readonly limit?: number },
  ): readonly AnyPlace[];
}
