const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MiB characters per chunk
const STRING_SLICE_SIZE = 1024 * 1024; // 1 MiB characters per string escape slice

function resolveToJson(value: unknown, key: string): unknown {
  if (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    return (value as { toJSON: (k: string) => unknown }).toJSON(key);
  }
  return value;
}

function unwrapBoxedPrimitive(value: unknown): unknown {
  if (value instanceof Number) return Number(value);
  if (value instanceof String) return String(value);
  if (value instanceof Boolean) return value.valueOf();
  return value;
}

/**
 * Streams a JavaScript value into an array of compact JSON string chunks so
 * very large payloads (e.g. high-poly Babylon scenes or embedded base64
 * textures) never exceed V8's maximum single-string length.
 */
export function serializeJsonToChunks(value: unknown, chunkSize = DEFAULT_CHUNK_SIZE): string[] {
  const effectiveChunkSize = Math.max(1024, chunkSize);
  const chunks: string[] = [];
  const buffer: string[] = [];
  let bufferLen = 0;

  const flush = (): void => {
    if (buffer.length > 0) {
      chunks.push(buffer.join(''));
      buffer.length = 0;
      bufferLen = 0;
    }
  };

  const write = (str: string): void => {
    if (str.length >= effectiveChunkSize) {
      flush();
      chunks.push(str);
      return;
    }
    buffer.push(str);
    bufferLen += str.length;
    if (bufferLen >= effectiveChunkSize) {
      flush();
    }
  };

  const writeString = (str: string): void => {
    if (str.length <= STRING_SLICE_SIZE) {
      write(JSON.stringify(str));
      return;
    }
    write('"');
    let offset = 0;
    while (offset < str.length) {
      let end = Math.min(offset + STRING_SLICE_SIZE, str.length);
      // Avoid splitting a UTF-16 surrogate pair across slice boundaries
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          end += 1;
        }
      }
      const escaped = JSON.stringify(str.slice(offset, end));
      write(escaped.slice(1, -1));
      offset = end;
    }
    write('"');
  };

  const serializeResolved = (val: unknown, seen: Set<object>): void => {
    const unwrapped = unwrapBoxedPrimitive(val);
    if (unwrapped === null) {
      write('null');
      return;
    }

    const type = typeof unwrapped;
    if (type === 'boolean') {
      write(unwrapped ? 'true' : 'false');
      return;
    }
    if (type === 'number') {
      write(Number.isFinite(unwrapped as number) ? String(unwrapped) : 'null');
      return;
    }
    if (type === 'string') {
      writeString(unwrapped as string);
      return;
    }
    if (type === 'bigint') {
      throw new TypeError('Do not know how to serialize a BigInt');
    }

    const obj = unwrapped as object;
    if (seen.has(obj)) {
      throw new TypeError('Converting circular structure to JSON');
    }
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        write('[');
        for (let i = 0; i < obj.length; i++) {
          if (i > 0) write(',');
          const elem = unwrapBoxedPrimitive(resolveToJson(obj[i], String(i)));
          if (elem === undefined || typeof elem === 'function' || typeof elem === 'symbol') {
            write('null');
          } else {
            serializeResolved(elem, seen);
          }
        }
        write(']');
      } else {
        write('{');
        const record = obj as Record<string, unknown>;
        const keys = Object.keys(record);
        let first = true;
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const propVal = unwrapBoxedPrimitive(resolveToJson(record[k], k));
          if (
            propVal === undefined ||
            typeof propVal === 'function' ||
            typeof propVal === 'symbol'
          ) {
            continue;
          }
          if (!first) {
            write(',');
          }
          first = false;
          writeString(k);
          write(':');
          serializeResolved(propVal, seen);
        }
        write('}');
      }
    } finally {
      seen.delete(obj);
    }
  };

  const root = unwrapBoxedPrimitive(resolveToJson(value, ''));
  if (root === undefined || typeof root === 'function' || typeof root === 'symbol') {
    return [];
  }

  serializeResolved(root, new Set<object>());
  flush();
  return chunks;
}

/**
 * Serializes a JavaScript value into a compact JSON Blob.
 * Uses native JSON.stringify on the fast path and automatically falls back to
 * chunked streaming serialization if the output exceeds the JS engine's
 * maximum string length (RangeError: Invalid string length).
 */
export function serializeJsonToBlob(
  value: unknown,
  mimeType = 'application/json',
  chunkSize = DEFAULT_CHUNK_SIZE
): Blob {
  try {
    const jsonText = JSON.stringify(value);
    return new Blob([jsonText ?? ''], { type: mimeType });
  } catch (err) {
    if (!(err instanceof RangeError)) {
      throw err;
    }
    const chunks = serializeJsonToChunks(value, chunkSize);
    return new Blob(chunks, { type: mimeType });
  }
}
