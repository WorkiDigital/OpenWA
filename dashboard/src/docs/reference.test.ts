import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReference } from '../../../scripts/generate-docs-reference.mjs';
import { GUIDES } from './guides.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const reference = read('./reference.generated.json') as Array<{ key: string }>;
const summaries = read('./summaries.pt.json') as Record<string, string>;

test('the /docs reference matches openapi.json (run scripts/generate-docs-reference.mjs)', () => {
  assert.deepEqual(reference, JSON.parse(JSON.stringify(buildReference(read('../../../openapi.json')))));
});

test('every route on /docs has a Portuguese summary, and no summary is left over', () => {
  assert.deepEqual(Object.keys(summaries).sort(), reference.map(route => route.key).sort());
});

test('the webhook guide explains every event the API accepts, in both languages', () => {
  const dto = readFileSync(new URL('../../../src/modules/webhook/dto/webhook.dto.ts', import.meta.url), 'utf8');
  const list = /WEBHOOK_EVENTS\b[^=]*=\s*\[([\s\S]*?)\]/.exec(dto);
  assert.ok(list, 'WEBHOOK_EVENTS list not found');
  const accepted = [...list[1].matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map(match => match[1]).sort();
  const guide = GUIDES.find(item => item.id === 'webhooks');
  assert.ok(guide);
  for (const lang of ['pt', 'en'] as const) {
    const listed = guide.blocks
      .flatMap(block => (block.kind === 'table' ? block.rows[lang].map(row => row[0]) : []))
      .sort();
    assert.deepEqual(listed, accepted);
  }
});
