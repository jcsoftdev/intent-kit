import type {
  FailureCode,
  GoalStep,
  Interpretation,
  JsonObject,
  PlaceKind,
} from '@jcsoftdev/intent-core';

export type AgentMove =
  | { readonly tool: 'findAction'; readonly query: string }
  | { readonly tool: 'findPlace'; readonly query: string }
  | { readonly tool: 'lookUp'; readonly entity: string; readonly text: string }
  | {
      readonly tool: 'act';
      readonly capabilityId: string;
      readonly input: JsonObject;
      readonly isLast: boolean;
    }
  | { readonly tool: 'letThemChoose' }
  | { readonly tool: 'ask'; readonly question: string; readonly options?: readonly string[] }
  | { readonly tool: 'finish'; readonly message: string };

export interface UnreadableMove {
  readonly tool: 'unreadable';
  readonly reason?: string;
}

export type AgentTool = AgentMove['tool'];

export interface ActionView {
  readonly id: string;
  readonly description: string;
  readonly examples: readonly string[];
  readonly inputJsonSchema: JsonObject;
  readonly takes: string;
  readonly records: readonly { readonly path: string; readonly entity: string }[];
  readonly changesData: boolean;
  readonly asksFirst: boolean;
  readonly foundAt: readonly string[];
}

export interface DirectionView {
  readonly title: string;
  readonly by: 'address' | 'capability' | 'hand';
  readonly capabilityId?: string;
  readonly gesture?: string;
}

export interface PlaceView {
  readonly title: string;
  readonly kind: PlaceKind;
  readonly path: string;
  readonly purpose: string;
  readonly holds: readonly string[];
  readonly directions: readonly DirectionView[];
  readonly actions: readonly string[];
}

export interface OptionView {
  readonly label: string;
  readonly detail?: string;
}

export interface MissingView {
  readonly path: string;
  readonly prompt: string;
  readonly options: readonly OptionView[];
}

export type AgentObservation =
  | {
      readonly result: 'actions';
      readonly actions: readonly ActionView[];
      readonly notForThisRole?: readonly string[];
    }
  | { readonly result: 'places'; readonly places: readonly PlaceView[] }
  | { readonly result: 'found'; readonly option: OptionView }
  | {
      readonly result: 'choices';
      readonly options: readonly OptionView[];
      readonly path?: string;
      readonly noneMatches?: true;
    }
  | { readonly result: 'notFound'; readonly nearest: readonly OptionView[] }
  | { readonly result: 'missing'; readonly fields: readonly MissingView[] }
  | { readonly result: 'refused'; readonly reason: string }
  | { readonly result: 'rejected'; readonly code: FailureCode }
  | { readonly result: 'alreadyDone' }
  | { readonly result: 'repeated' }
  | { readonly result: 'nothingToChoose' }
  | { readonly result: 'unreadableMove'; readonly reason?: string };

export interface AgentExchange {
  readonly move: AgentMove | UnreadableMove;
  readonly observation: AgentObservation;
}

export interface AgentModelRequest {
  readonly goal: string;
  readonly locale: string;
  readonly source: 'text' | 'voice';
  readonly here?: PlaceView;
  readonly selected?: string;
  readonly steps: readonly GoalStep[];
  readonly entities: readonly string[];
  readonly exchanges: readonly AgentExchange[];
  readonly movesLeft: number;
}

export interface AgentModel {
  next(
    request: AgentModelRequest,
    options: { signal: AbortSignal },
  ): Promise<AgentMove | UnreadableMove | undefined>;
}

export type Clarifiable = Extract<Interpretation, { status: 'incomplete' | 'ambiguous' }>;
