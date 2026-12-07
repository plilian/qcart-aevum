import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';

const Ajv = (AjvModule as any).default ?? AjvModule;
const addFormats = (addFormatsModule as any).default ?? addFormatsModule;

/** Shared JSON Schema validator for service input/output schemas (draft-07 subset). */
export const ajv = new Ajv({ allErrors: true, strict: false, useDefaults: true, coerceTypes: false });
addFormats(ajv);

const cache = new Map<string, any>();

export function validateJson(schema: object, data: unknown): { ok: true } | { ok: false; errors: string[] } {
  const key = JSON.stringify(schema);
  let fn = cache.get(key);
  if (!fn) {
    fn = ajv.compile(schema);
    cache.set(key, fn);
  }
  if (fn(data)) return { ok: true };
  return {
    ok: false,
    errors: (fn.errors ?? []).slice(0, 10).map((e: any) => `${e.instancePath || '(root)'} ${e.message}`),
  };
}

export function isValidSchema(schema: unknown): boolean {
  try {
    ajv.compile(schema as object);
    return true;
  } catch {
    return false;
  }
}
