export type ScriptedMove<TRequest, TMove> =
  TMove | undefined | ((request: TRequest) => TMove | undefined);

export interface ScriptedAgentModel<TRequest, TMove> {
  requests(): readonly TRequest[];
  next(request: TRequest, options: { signal: AbortSignal }): Promise<TMove | undefined>;
}

export const createScriptedAgentModel = <TRequest, TMove extends object>(
  script: readonly ScriptedMove<TRequest, TMove>[],
): ScriptedAgentModel<TRequest, TMove> => {
  const received: TRequest[] = [];
  return {
    requests: () => [...received],
    async next(request, { signal }) {
      signal.throwIfAborted();
      const move = script[received.length];
      received.push(request);
      return typeof move === 'function' ? move(request) : move;
    },
  };
};
