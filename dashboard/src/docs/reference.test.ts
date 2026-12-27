import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReference } from '../../../scripts/generate-docs-reference.mjs';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const reference = read('./reference.generated.json') as Array<{ key: string }>;
const summaries = read('./summaries.pt.json') as Record<string, string>;

test('the /docs reference matches openapi.json (run scripts/generate-docs-reference.mjs)', () => {
  assert.deepEqual(reference, JSON.parse(JSON.stringify(buildReference(read('../../../openapi.json')))));
});

test('every route on /docs has a Portuguese summary, and no summary is left over', () => {
  assert.deepEqual(Object.keys(summaries).sort(), reference.map(route => route.key).sort());
});
