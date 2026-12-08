import { readFileSync } from 'node:fs';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import { expect } from 'vitest';

type Schema = Parameters<AjvJsonSchemaValidator['getValidator']>[0];

// Captured with tools/list over STDIO from the npm archive selected by the
// Windows runtime lock at ed02589, with the operations profile and writes disabled.
export const publishedOutputs: Record<string, Schema | null> = JSON.parse(
  readFileSync(new URL('../../../fixtures/tool-outputs-3.6.0.json', import.meta.url), 'utf8'),
);

const ajv = new AjvJsonSchemaValidator();
const validators = new Map<string, ReturnType<typeof ajv.getValidator>>();

export function expectPublishedOutput(name: string, result: unknown, args?: Record<string, unknown>): void {
  const schema = publishedOutputs[name];
  if (!schema || args?.result_format !== undefined || args?.include_completed_at === true) return;
  const { structuredContent, isError } = JSON.parse(JSON.stringify(result));
  if (isError) return;
  let validate = validators.get(name);
  if (!validate) {
    validate = ajv.getValidator(schema);
    validators.set(name, validate);
  }
  const outcome = validate(structuredContent);
  if (!outcome.valid) expect.fail(`${name} against the published 3.6.0 output schema: ${JSON.stringify(outcome)}`);
}
