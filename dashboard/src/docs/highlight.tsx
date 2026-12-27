import type { ReactNode } from 'react';

// Just enough colouring for the samples on /docs: comments, strings, HTTP verbs and literals.
const TOKEN =
  /(^\s*#[^\n]*)|("(?:[^"\\\n]|\\.)*"|'[^'\n]*')|\b(GET|POST|PUT|PATCH|DELETE|curl|const)\b|\b(true|false|null|\d+)\b/gm;
const CLASSES = ['tok-comment', 'tok-string', 'tok-verb', 'tok-number'];

export function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(TOKEN)) {
    const at = match.index;
    if (at > last) out.push(code.slice(last, at));
    const kind = match.slice(1).findIndex(group => group !== undefined);
    out.push(
      <span key={at} className={CLASSES[kind]}>
        {match[0]}
      </span>,
    );
    last = at + match[0].length;
  }
  out.push(code.slice(last));
  return out;
}
