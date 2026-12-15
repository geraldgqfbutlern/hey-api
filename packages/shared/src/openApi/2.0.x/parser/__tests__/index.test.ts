import { Logger } from '@hey-api/codegen-core';
import type { OpenAPIV2 } from '@hey-api/spec-types';

import { Context } from '../../../../ir/context';
import { parseV2_0_X } from '../index';

function createContext(spec: OpenAPIV2.Document) {
  return new Context({
    config: {
      input: [],
      logs: {},
      // @ts-expect-error
      output: {
        case: undefined,
        entryFile: false,
        path: '',
      },
      // @ts-expect-error - partial config for testing
      parser: {
        pagination: {
          keywords: ['after', 'before', 'cursor', 'offset', 'page', 'start'],
        },
        transforms: {
          enums: { case: 'PascalCase', enabled: false, mode: 'root', name: '{{name}}Enum' },
          propertiesRequiredByDefault: false,
          readWrite: {
            enabled: false,
            requests: { case: 'preserve', name: '{{name}}Writable' },
            responses: { case: 'preserve', name: '{{name}}' },
          },
        },
      },
      pluginOrder: [],
      plugins: {},
    },
    dependencies: {},
    logger: new Logger(),
    spec,
  });
}

describe('parseV2_0_X', () => {
  it('encodes $ref for definition name containing /', () => {
    const spec: OpenAPIV2.Document = {
      definitions: {
        'node/type': {
          properties: {
            id: { type: 'string' },
          },
          type: 'object',
        },
      },
      info: { title: 'Test', version: '1' },
      paths: {},
      swagger: '2.0',
    };
    const context = createContext(spec);
    parseV2_0_X(context);
    expect(context.ir.components?.schemas?.['node/type']).toBeDefined();
  });

  it('encodes $ref for definition name containing ~', () => {
    const spec: OpenAPIV2.Document = {
      definitions: {
        'type~special': {
          properties: {
            id: { type: 'string' },
          },
          type: 'object',
        },
      },
      info: { title: 'Test', version: '1' },
      paths: {},
      swagger: '2.0',
    };
    const context = createContext(spec);
    parseV2_0_X(context);
    expect(context.ir.components?.schemas?.['type~special']).toBeDefined();
  });

  it('encodes $ref for definition name containing / and ~', () => {
    const spec: OpenAPIV2.Document = {
      definitions: {
        'node/type~special': {
          properties: {
            id: { type: 'string' },
          },
          type: 'object',
        },
      },
      info: { title: 'Test', version: '1' },
      paths: {},
      swagger: '2.0',
    };
    const context = createContext(spec);
    parseV2_0_X(context);
    expect(context.ir.components?.schemas?.['node/type~special']).toBeDefined();
  });

  describe('path-level parameters', () => {
    const responses: OpenAPIV2.ResponsesObject = { 200: { description: 'OK' } };

    const createSpec = (pathItem: OpenAPIV2.PathItemObject): OpenAPIV2.Document => ({
      info: { title: 'Test', version: '1' },
      paths: { '/foo': pathItem },
      swagger: '2.0',
    });

    const parse = (pathItem: OpenAPIV2.PathItemObject) => {
      const context = createContext(createSpec(pathItem));
      parseV2_0_X(context);
      return context.ir.paths?.['/foo'];
    };

    it('inherits body parameter in every operation', () => {
      const paths = parse({
        get: { responses },
        parameters: [
          {
            in: 'body',
            name: 'payload',
            required: true,
            schema: { properties: { id: { type: 'string' } }, type: 'object' },
          },
        ],
        post: { responses },
      });

      for (const method of ['get', 'post'] as const) {
        expect(paths?.[method]?.body).toEqual({
          mediaType: 'application/json',
          required: true,
          schema: { properties: { id: { type: 'string' } }, type: 'object' },
          type: 'json',
        });
      }
    });

    it('inherits referenced body parameter', () => {
      const context = createContext({
        info: { title: 'Test', version: '1' },
        parameters: {
          Payload: {
            in: 'body',
            name: 'payload',
            schema: { properties: { id: { type: 'string' } }, type: 'object' },
          },
        },
        paths: {
          '/foo': {
            parameters: [{ $ref: '#/parameters/Payload' }],
            post: { responses },
          },
        },
        swagger: '2.0',
      });
      parseV2_0_X(context);

      expect(context.ir.paths?.['/foo']?.post?.body?.schema).toEqual({
        properties: { id: { type: 'string' } },
        type: 'object',
      });
    });

    it('inherits formData parameters', () => {
      const paths = parse({
        parameters: [
          { in: 'formData', name: 'file', required: true, type: 'file' },
          { in: 'formData', name: 'info', type: 'string' },
        ],
        post: { consumes: ['multipart/form-data'], responses },
      });

      expect(paths?.post?.body).toEqual({
        mediaType: 'multipart/form-data',
        required: true,
        schema: {
          properties: {
            file: { format: 'binary', type: 'string' },
            info: { type: 'string' },
          },
          required: ['file'],
          type: 'object',
        },
        type: 'form-data',
      });
    });

    it('inherits body parameter alongside operation parameters', () => {
      const paths = parse({
        parameters: [
          { in: 'body', name: 'payload', schema: { type: 'object' } },
          { in: 'query', name: 'shared', type: 'string' },
        ],
        post: {
          parameters: [{ in: 'query', name: 'own', type: 'string' }],
          responses,
        },
      });

      expect(paths?.post?.body?.schema).toEqual({
        additionalProperties: { type: 'unknown' },
        type: 'object',
      });
      expect(Object.keys(paths?.post?.parameters?.query ?? {})).toEqual(['shared', 'own']);
    });

    it('overrides body parameter with operation-level body parameter', () => {
      const paths = parse({
        parameters: [
          {
            in: 'body',
            name: 'payload',
            required: true,
            schema: { properties: { id: { type: 'string' } }, type: 'object' },
          },
        ],
        post: {
          parameters: [
            {
              in: 'body',
              name: 'override',
              schema: { properties: { name: { type: 'string' } }, type: 'object' },
            },
          ],
          responses,
        },
      });

      expect(paths?.post?.body?.schema).toEqual({
        properties: { name: { type: 'string' } },
        type: 'object',
      });
      expect(paths?.post?.body?.required).toBeUndefined();
    });

    it('overrides formData parameter with operation-level parameter of the same name', () => {
      const paths = parse({
        parameters: [
          { in: 'formData', name: 'file', type: 'file' },
          { in: 'formData', name: 'info', type: 'string' },
        ],
        post: {
          consumes: ['multipart/form-data'],
          parameters: [{ in: 'formData', name: 'info', required: true, type: 'integer' }],
          responses,
        },
      });

      expect(paths?.post?.body?.schema).toEqual({
        properties: {
          file: { format: 'binary', type: 'string' },
          info: { type: 'integer' },
        },
        required: ['info'],
        type: 'object',
      });
    });

    it('supersedes path-level formData parameters with operation-level body parameter', () => {
      const paths = parse({
        parameters: [{ in: 'formData', name: 'file', type: 'file' }],
        post: {
          parameters: [
            {
              in: 'body',
              name: 'payload',
              schema: { properties: { id: { type: 'string' } }, type: 'object' },
            },
          ],
          responses,
        },
      });

      expect(paths?.post?.body).toEqual({
        mediaType: 'application/json',
        schema: { properties: { id: { type: 'string' } }, type: 'object' },
        type: 'json',
      });
    });

    it('supersedes path-level body parameter with operation-level formData parameters', () => {
      const paths = parse({
        parameters: [{ in: 'body', name: 'payload', schema: { $ref: '#/definitions/Foo' } }],
        post: {
          consumes: ['multipart/form-data'],
          parameters: [{ in: 'formData', name: 'file', type: 'file' }],
          responses,
        },
      });

      expect(paths?.post?.body).toEqual({
        mediaType: 'multipart/form-data',
        schema: {
          properties: { file: { format: 'binary', type: 'string' } },
          required: [],
          type: 'object',
        },
        type: 'form-data',
      });
    });

    it('does not mutate the spec', () => {
      const spec = createSpec({
        get: { responses },
        parameters: [{ in: 'body', name: 'payload', schema: { type: 'object' } }],
        post: {
          parameters: [{ in: 'formData', name: 'file', type: 'file' }],
          responses,
        },
      });
      const snapshot = structuredClone(spec);
      const context = createContext(spec);
      parseV2_0_X(context);

      expect(spec).toEqual(snapshot);
    });
  });
});
