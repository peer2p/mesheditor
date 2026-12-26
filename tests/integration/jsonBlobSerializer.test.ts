import { describe, it, expect, vi, afterEach } from 'vitest';
import { serializeJsonToBlob, serializeJsonToChunks } from '../../src/utils/jsonBlobSerializer';

describe('jsonBlobSerializer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches JSON.stringify output across complex nested structures', () => {
    const sample = {
      name: 'scene "test"\nwith\\escapes',
      count: 42,
      pi: 3.14159,
      nanVal: Number.NaN,
      infVal: Number.POSITIVE_INFINITY,
      negInfVal: Number.NEGATIVE_INFINITY,
      boolTrue: true,
      boolFalse: false,
      nil: null,
      omittedUndef: undefined,
      omittedFn: () => 123,
      omittedSym: Symbol('x'),
      arr: [1, 'two', null, undefined, () => {}, Number.NaN, { nested: [true, false] }],
      typed: new Float32Array([1.5, 2.5]),
      date: new Date('2026-01-02T03:04:05.000Z'),
      customToJson: {
        toJSON(key: string) {
          return { serializedFor: key, ok: true };
        },
      },
      boxed: [new Number(7), new String('hi'), new Boolean(false)],
      emptyObj: {},
      emptyArr: [],
    };

    const chunks = serializeJsonToChunks(sample, 1024);
    expect(chunks.join('')).toBe(JSON.stringify(sample));
  });

  it('splits large output into multiple chunks and produces valid JSON', () => {
    const positions = Array.from({ length: 10000 }, (_, i) => i * 0.125);
    const payload = {
      meshes: [{ name: 'mesh_0', positions }],
    };

    const chunks = serializeJsonToChunks(payload, 1024);
    expect(chunks.length).toBeGreaterThan(10);
    expect(JSON.parse(chunks.join(''))).toEqual(payload);
  });

  it('handles very long strings without splitting UTF-16 surrogate pairs', () => {
    // Build a string > 1 MiB with an emoji (surrogate pair) straddling the 1 MiB boundary
    const prefix = 'a'.repeat(1024 * 1024 - 1);
    const longStr = `${prefix}😀${'b'.repeat(100)}`;
    const payload = { textureData: longStr };

    const chunks = serializeJsonToChunks(payload, 1024 * 512);
    const joined = chunks.join('');
    expect(JSON.parse(joined)).toEqual(payload);
  });

  it('falls back to chunked serialization when native JSON.stringify throws RangeError', async () => {
    const payload = {
      autoClear: true,
      meshes: [{ name: 'heavy', positions: [1, 2, 3, 4, 5, 6] }],
    };

    const originalStringify = JSON.stringify;
    let calls = 0;
    vi.spyOn(JSON, 'stringify').mockImplementation(((val: any, ...rest: any[]) => {
      calls += 1;
      if (calls === 1) {
        throw new RangeError('Invalid string length');
      }
      return originalStringify(val, ...rest);
    }) as typeof JSON.stringify);

    const blob = serializeJsonToBlob(payload, 'application/json', 1024);
    expect(blob.type).toBe('application/json');
    const text = await blob.text();
    expect(JSON.parse(text)).toEqual(payload);
  });

  it('rethrows circular reference TypeError', () => {
    const circular: any = { a: 1 };
    circular.self = circular;

    expect(() => serializeJsonToChunks(circular)).toThrow(TypeError);
    expect(() => serializeJsonToBlob(circular)).toThrow(TypeError);
  });
});
