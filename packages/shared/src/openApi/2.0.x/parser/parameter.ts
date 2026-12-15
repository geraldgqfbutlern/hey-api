import type { OpenAPIV2 } from '@hey-api/spec-types';

import type { Context } from '../../../ir/context';
import type { IR } from '../../../ir/types';
import { mergeParametersObjects } from '../../shared/utils/parameter';
import { paginationField } from './pagination';
import { parseExtensions, schemaToIrSchema } from './schema';

type Parameter = Exclude<OpenAPIV2.ParameterObject, { in: 'body' }>;

interface OperationParameters {
  parameters: IR.ParametersObject | undefined;
  requestBody: Array<OpenAPIV2.ParameterObject>;
}

/**
 * Returns default parameter `explode` based on value of `collectionFormat`.
 */
function defaultExplode(collectionFormat: Parameter['collectionFormat']): boolean {
  switch (collectionFormat) {
    case 'multi':
      return true;
    case 'csv':
    case 'pipes':
    case 'ssv':
    case 'tsv':
    default:
      return false;
  }
}

/**
 * Returns default parameter `style` based on value of `in`.
 */
function defaultStyle(_in: Parameter['in']): Required<IR.ParameterObject>['style'] {
  switch (_in) {
    case 'header':
    case 'path':
      return 'simple';
    case 'query':
    default:
      return 'form';
  }
}

/**
 * Splits a parameter array into IR parameters and request body parameters.
 * Body and formData parameters are returned separately instead of being
 * converted, they describe the request body instead of a parameter location.
 */
export function parametersArrayToObject({
  context,
  parameters,
}: {
  context: Context;
  parameters?: ReadonlyArray<OpenAPIV2.ParameterObject | OpenAPIV2.ReferenceObject>;
}): OperationParameters {
  const parametersObject: IR.ParametersObject = {};
  const requestBody: Array<OpenAPIV2.ParameterObject> = [];

  for (const parameterOrReference of parameters ?? []) {
    const parameter =
      '$ref' in parameterOrReference
        ? context.dereference<OpenAPIV2.ParameterObject>(parameterOrReference)
        : parameterOrReference;

    // push request body parameters into a separate field
    if (parameter.in === 'body' || parameter.in === 'formData') {
      requestBody.push(parameter);
      continue;
    }

    if (!parametersObject[parameter.in]) {
      parametersObject[parameter.in] = {};
    }

    // lowercase keys for case insensitive access
    parametersObject[parameter.in]![parameter.name.toLocaleLowerCase()] = parameterToIrParameter({
      $ref: `#/todo/real/path/to/parameter/${parameter.name}`,
      context,
      parameter,
    });
  }

  return {
    parameters: Object.keys(parametersObject).length ? parametersObject : undefined,
    requestBody,
  };
}

/**
 * Returns the key identifying a request body parameter. Parameters sharing
 * a key override each other.
 */
function requestBodyParameterKey(parameter: OpenAPIV2.ParameterObject): string {
  // there can be one body parameter at most, its name is documentation only
  return parameter.in === 'body' ? parameter.in : `${parameter.in}:${parameter.name}`;
}

/**
 * Merges path-level and operation-level request body parameters.
 *
 * An operation-level parameter overrides a path-level parameter sharing the
 * same name and location, but never removes the others. An operation-level
 * body parameter overrides any path-level body parameter regardless of its
 * name. Body and formData parameters cannot be combined, so operation-level
 * parameters of one kind supersede path-level parameters of the other kind.
 */
export function mergeRequestBodyParameters({
  operation,
  path,
}: {
  operation: ReadonlyArray<OpenAPIV2.ParameterObject>;
  path: ReadonlyArray<OpenAPIV2.ParameterObject>;
}): Array<OpenAPIV2.ParameterObject> {
  const operationHasBody = operation.some((parameter) => parameter.in === 'body');
  const operationHasFormData = operation.some((parameter) => parameter.in === 'formData');
  const merged = new Map<string, OpenAPIV2.ParameterObject>();

  for (const parameter of path) {
    if (parameter.in === 'body' && (operationHasBody || operationHasFormData)) {
      continue;
    }

    if (parameter.in === 'formData' && operationHasBody) {
      continue;
    }

    merged.set(requestBodyParameterKey(parameter), parameter);
  }

  for (const parameter of operation) {
    merged.set(requestBodyParameterKey(parameter), parameter);
  }

  return Array.from(merged.values());
}

/**
 * Returns the parameters of an operation, i.e. its own parameters merged
 * with the parameters inherited from the path item.
 */
export function mergeOperationParameters({
  context,
  operation,
  pathParameters,
}: {
  context: Context;
  operation: OpenAPIV2.OperationObject;
  pathParameters: OperationParameters;
}): OperationParameters {
  const operationParameters = parametersArrayToObject({
    context,
    parameters: operation.parameters,
  });

  return {
    parameters: mergeParametersObjects({
      source: operationParameters.parameters,
      target: pathParameters.parameters,
    }),
    requestBody: mergeRequestBodyParameters({
      operation: operationParameters.requestBody,
      path: pathParameters.requestBody,
    }),
  };
}

function parameterToIrParameter({
  $ref,
  context,
  parameter,
}: {
  $ref: string;
  context: Context;
  parameter: Parameter;
}): IR.ParameterObject {
  const schema = parameter;

  const finalSchema: OpenAPIV2.SchemaObject =
    schema && '$ref' in schema
      ? {
          allOf: [
            {
              ...schema,
              $ref: schema.$ref as string,
              required: Array.isArray(schema.required) ? schema.required : [],
              type: schema.type as OpenAPIV2.SchemaObject['type'],
            },
          ],
          description: parameter.description,
        }
      : {
          description: parameter.description,
          ...schema,
          required: Array.isArray(schema.required) ? schema.required : [],
          type: schema.type as OpenAPIV2.SchemaObject['type'],
        };

  const pagination = paginationField({
    context,
    name: parameter.name,
    schema: finalSchema,
  });

  const style = defaultStyle(parameter.in);
  const explode = defaultExplode(parameter.collectionFormat);
  const allowReserved = false;

  const irParameter: IR.ParameterObject = {
    allowReserved,
    explode,
    location: parameter.in as IR.ParameterObject['location'],
    name: parameter.name,
    schema: schemaToIrSchema({
      context,
      schema: finalSchema,
      state: {
        $ref,
        circularReferenceTracker: new Set(),
      },
    }),
    style,
  };

  if (parameter.description) {
    irParameter.description = parameter.description;
  }

  if (pagination) {
    irParameter.pagination = pagination;
  }

  if (parameter.required) {
    irParameter.required = parameter.required;
  }

  parseExtensions({
    source: parameter,
    target: irParameter,
  });

  return irParameter;
}
