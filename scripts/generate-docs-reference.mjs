// Builds the endpoint reference of the public /docs page from openapi.json, so it cannot drift from the API.
// Run after `npm run openapi:export`: node scripts/generate-docs-reference.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const spec = JSON.parse(readFileSync(new URL('openapi.json', root), 'utf8'));

/** Route groups an integrator uses, in page order. Administration and internal routes are left out. */
export const TAGS = [
  'sessions',
  'messages',
  'webhooks',
  'contacts',
  'groups',
  'labels',
  'channels',
  'status',
  'media',
  'catalog',
  'templates',
  'automation',
  'profile',
  'calls',
  'search',
  'health',
];

const deref = schema => (schema?.$ref ? spec.components.schemas[schema.$ref.split('/').pop()] : schema);

function typeOf(schema) {
  if (schema?.$ref) return 'object';
  if (schema?.allOf || schema?.oneOf) return 'object';
  if (schema?.type === 'array') return `${typeOf(schema.items)}[]`;
  return schema?.type ?? 'object';
}

export function buildReference(document = spec) {
  const routes = [];
  for (const [path, methods] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const tag = operation.tags?.[0];
      if (!TAGS.includes(tag)) continue;
      const body = deref(operation.requestBody?.content?.['application/json']?.schema);
      const required = new Set(body?.required ?? []);
      const fields = Object.entries(body?.properties ?? {}).map(([name, property]) => {
        const values = property.enum ?? property.items?.enum;
        return { name, type: typeOf(property), required: required.has(name), ...(values ? { values } : {}) };
      });
      const query = (operation.parameters ?? []).filter(p => p.in === 'query').map(p => p.name);
      routes.push({
        key: `${method.toUpperCase()} ${path}`,
        tag,
        summary: operation.summary ?? '',
        ...(fields.length ? { fields } : {}),
        ...(query.length ? { query } : {}),
      });
    }
  }
  return routes.sort((a, b) => TAGS.indexOf(a.tag) - TAGS.indexOf(b.tag));
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const target = new URL('dashboard/src/docs/reference.generated.json', root);
  writeFileSync(target, `${JSON.stringify(buildReference(), null, 1)}\n`);
  console.log(`${buildReference().length} routes`);
}
