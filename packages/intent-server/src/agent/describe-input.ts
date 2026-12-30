import type { AnyDescriptor, JsonObject, JsonValue } from '@jcsoftdev/intent-core';

const ITEM = '[]';
const ANYTHING = 'any';
const TEXT = 'text';

type InputSource = Pick<AnyDescriptor, 'entities'>;

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const objectsIn = (value: JsonValue | undefined): readonly JsonObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

const isSafeBound = (value: JsonValue | undefined): value is number =>
  typeof value === 'number' && Math.abs(value) < Number.MAX_SAFE_INTEGER;

const rangeOf = ({ minimum, maximum }: JsonObject): string =>
  isSafeBound(minimum) || isSafeBound(maximum)
    ? ` ${isSafeBound(minimum) ? minimum : ''}..${isSafeBound(maximum) ? maximum : ''}`
    : '';

const withNote = (text: string, node: JsonObject): string =>
  typeof node.description === 'string' ? `${text} (${node.description})` : text;

export const describeInput = (
  schema: JsonObject,
  { entities }: InputSource,
  unsaid: readonly string[] = [],
): string => {
  const kinds = new Map(entities.map(({ path, entity }) => [path, entity]));
  const hidden = new Set(unsaid);

  const fieldsOf = (node: JsonObject, path: string): string => {
    const required = new Set(Array.isArray(node.required) ? node.required : []);
    return Object.entries(isObject(node.properties) ? node.properties : {})
      .map(([name, child]) => ({ name, child, at: path === '' ? name : `${path}.${name}` }))
      .filter(({ at }) => !hidden.has(at))
      .map(
        ({ name, child, at }) =>
          `${name}${required.has(name) ? '' : '?'}: ${isObject(child) ? typeOf(child, at) : ANYTHING}`,
      )
      .join(', ');
  };

  const bareTypeOf = (node: JsonObject, path: string): string => {
    if (Array.isArray(node.enum)) {
      return node.enum.map((value) => String(value)).join('|');
    }
    if (node.const !== undefined) {
      return String(node.const);
    }
    const branches = [...objectsIn(node.anyOf), ...objectsIn(node.oneOf)];
    if (branches.length > 0) {
      return [...new Set(branches.map((branch) => typeOf(branch, path)))].join('|');
    }
    switch (node.type) {
      case 'string':
        return TEXT;
      case 'integer':
      case 'number':
        return `${node.type === 'integer' ? 'int' : 'number'}${rangeOf(node)}`;
      case 'array':
        return `[${isObject(node.items) ? typeOf(node.items, `${path}${ITEM}`) : ANYTHING}]`;
      case 'object':
        return `{${fieldsOf(node, path)}}`;
      case 'boolean':
        return 'true|false';
      default:
        return ANYTHING;
    }
  };

  const typeOf = (node: JsonObject, path: string): string =>
    withNote(kinds.get(path) ?? bareTypeOf(node, path), node);

  const branches = [...objectsIn(schema.anyOf), ...objectsIn(schema.oneOf)];
  return branches.length > 0
    ? branches.map((branch) => fieldsOf(branch, '')).join(' | ')
    : fieldsOf(schema, '');
};
