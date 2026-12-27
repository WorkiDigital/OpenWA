import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Copy,
  CreditCard,
  Info,
  ListChecks,
  Menu,
  MousePointerClick,
  Phone,
  Plug,
  Search,
  Send,
  Webhook,
  X,
  type LucideIcon,
} from 'lucide-react';
import { GUIDES, type Block, type Guide, type Lang } from '../docs/guides';
import { highlight } from '../docs/highlight';
import reference from '../docs/reference.generated.json';
import summariesPt from '../docs/summaries.pt.json';
import './ApiDocs.css';

interface Field {
  name: string;
  type: string;
  required: boolean;
  values?: string[];
}
interface Endpoint {
  key: string;
  tag: string;
  summary: string;
  fields?: Field[];
  query?: string[];
}
const ENDPOINTS = reference as Endpoint[];
const SUMMARIES_PT = summariesPt as Record<string, string>;

const TAGS: Record<string, Record<Lang, string>> = {
  sessions: { pt: 'Sessões e conversas', en: 'Sessions and chats' },
  messages: { pt: 'Mensagens', en: 'Messages' },
  webhooks: { pt: 'Webhooks', en: 'Webhooks' },
  contacts: { pt: 'Contatos', en: 'Contacts' },
  groups: { pt: 'Grupos', en: 'Groups' },
  labels: { pt: 'Etiquetas', en: 'Labels' },
  channels: { pt: 'Canais', en: 'Channels' },
  status: { pt: 'Status', en: 'Status' },
  media: { pt: 'Conversão de mídia', en: 'Media conversion' },
  catalog: { pt: 'Catálogo', en: 'Catalog' },
  templates: { pt: 'Modelos', en: 'Templates' },
  automation: { pt: 'Respostas automáticas', en: 'Autoreply rules' },
  profile: { pt: 'Perfil', en: 'Profile' },
  calls: { pt: 'Links e recusa de ligação', en: 'Call links and rejection' },
  search: { pt: 'Pesquisa', en: 'Search' },
  health: { pt: 'Saúde do serviço', en: 'Health' },
};

const ICONS: Record<string, LucideIcon> = {
  inicio: BookOpen,
  conectar: Plug,
  enviar: Send,
  botoes: MousePointerClick,
  pix: CreditCard,
  ligacao: Phone,
  webhooks: Webhook,
  mcp: Bot,
  erros: ListChecks,
};

const WORDS = {
  pt: {
    title: 'Documentação',
    guides: 'Guias',
    api: 'Referência da API',
    search: 'Buscar na documentação',
    nothing: 'Nada encontrado.',
    onPage: 'Nesta página',
    previous: 'Anterior',
    next: 'Próximo',
    copy: 'Copiar',
    copied: 'Copiado',
    note: 'Atenção',
    body: 'Corpo da requisição',
    query: 'Filtros na URL',
    field: 'Campo',
    type: 'Tipo',
    required: 'obrigatório',
    example: 'Exemplo',
    menu: 'Menu',
    routes: 'rotas',
  },
  en: {
    title: 'Documentation',
    guides: 'Guides',
    api: 'API reference',
    search: 'Search the docs',
    nothing: 'Nothing found.',
    onPage: 'On this page',
    previous: 'Previous',
    next: 'Next',
    copy: 'Copy',
    copied: 'Copied',
    note: 'Note',
    body: 'Request body',
    query: 'Query parameters',
    field: 'Field',
    type: 'Type',
    required: 'required',
    example: 'Example',
    menu: 'Menu',
    routes: 'routes',
  },
};

/** `/docs`, `/docs/<guide>` or `/docs/api/<tag>`; anything unknown opens the overview. */
function pageOf(pathname: string): { guide?: Guide; tag?: string; path: string } {
  const [, , first, second] = pathname.split('/');
  if (first === 'api') {
    const tag = second && second in TAGS ? second : 'sessions';
    return { tag, path: `/docs/api/${tag}` };
  }
  const guide = GUIDES.find(item => item.id === first) ?? GUIDES[0];
  return { guide, path: `/docs/${guide.id}` };
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

const summaryOf = (endpoint: Endpoint, lang: Lang) => (lang === 'pt' ? SUMMARIES_PT[endpoint.key] : endpoint.summary);

/** A starting command for a route: real method, path and required fields, with values left to fill in. */
function curlFor(endpoint: Endpoint, base: string) {
  const [method, path] = endpoint.key.split(' ');
  const lines = [`curl${method === 'GET' ? '' : ` -X ${method}`} "${base}${path}"`, '-H "X-API-Key: SUA_CHAVE"'];
  const needed = endpoint.fields?.filter(field => field.required) ?? [];
  if (needed.length) {
    const value = (field: Field) => {
      if (field.values) return field.type.endsWith('[]') ? [field.values[0]] : field.values[0];
      if (field.name === 'chatId') return '5585999999999@c.us';
      if (field.type.endsWith('[]')) return [];
      if (field.type === 'boolean') return true;
      if (field.type === 'number' || field.type === 'integer') return 0;
      return field.type === 'object' ? {} : `<${field.name}>`;
    };
    lines.push('-H "Content-Type: application/json"');
    lines.push(`-d '${JSON.stringify(Object.fromEntries(needed.map(field => [field.name, value(field)])))}'`);
  }
  return lines.join(' \\\n  ');
}

function CodeBlock({ code, lang }: { code: string; lang: Lang }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    // Refused on an insecure origin, where the button then simply does not confirm.
    navigator.clipboard?.writeText(code).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };
  return (
    <div className="api-docs-code">
      <button type="button" onClick={copy} aria-label={copied ? WORDS[lang].copied : WORDS[lang].copy}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
      <pre dir="ltr">
        <code>{highlight(code)}</code>
      </pre>
    </div>
  );
}

function GuideBlock({ block, lang, fill }: { block: Block; lang: Lang; fill: (value: string) => string }) {
  if (block.kind === 'h') return <h2 id={slug(block.text[lang])}>{block.text[lang]}</h2>;
  if (block.kind === 'code') return <CodeBlock code={fill(block.code)} lang={lang} />;
  if (block.kind === 'table') {
    return (
      <div className="api-docs-scroll">
        <table>
          <thead>
            <tr>
              {block.head[lang].map(cell => (
                <th key={cell}>{fill(cell)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows[lang].map(row => (
              <tr key={row[0]}>
                {row.map(cell => (
                  <td key={cell}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.kind === 'note') {
    return (
      <div className="api-docs-note" role="note">
        <AlertTriangle size={18} aria-hidden="true" />
        <div>
          <strong>{WORDS[lang].note}</strong>
          <p>{fill(block.text[lang])}</p>
        </div>
      </div>
    );
  }
  return <p>{fill(block.text[lang])}</p>;
}

function EndpointCard({ endpoint, lang, fill }: { endpoint: Endpoint; lang: Lang; fill: (value: string) => string }) {
  const [method, path] = endpoint.key.split(' ');
  const words = WORDS[lang];
  return (
    <details className="api-docs-endpoint" id={slug(endpoint.key)}>
      <summary>
        <span className={`api-docs-method m-${method.toLowerCase()}`}>{method}</span>
        <code dir="ltr">{path}</code>
        <span className="api-docs-summary">{summaryOf(endpoint, lang)}</span>
      </summary>
      {endpoint.query && (
        <p>
          <strong>{words.query}:</strong> <code>{endpoint.query.join(', ')}</code>
        </p>
      )}
      {endpoint.fields && (
        <div className="api-docs-scroll">
          <table>
            <caption>{words.body}</caption>
            <thead>
              <tr>
                <th>{words.field}</th>
                <th>{words.type}</th>
              </tr>
            </thead>
            <tbody>
              {endpoint.fields.map(field => (
                <tr key={field.name}>
                  <td>
                    <code>{field.name}</code>
                    {field.required && <em>{words.required}</em>}
                  </td>
                  <td>{field.values ? field.values.join(' | ') : field.type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>
        <strong>{words.example}</strong>
      </p>
      <CodeBlock code={fill(curlFor(endpoint, window.location.origin))} lang={lang} />
    </details>
  );
}

/** The public API guide at /docs: no sign-in, no calls to the API, nothing about this installation's data. */
export default function ApiDocs() {
  const [lang, setLang] = useState<Lang>(() =>
    new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'pt',
  );
  const [page, setPage] = useState(() => pageOf(window.location.pathname));
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState(() => window.location.hash.slice(1));
  const searchRef = useRef<HTMLInputElement>(null);
  const words = WORDS[lang];

  const fill = (value: string) => {
    const text = value.replaceAll('{base}', window.location.origin);
    // The samples are written once; their placeholders read in the chosen language.
    return lang === 'en' ? text.replaceAll('SUA_CHAVE', 'YOUR_KEY').replaceAll('SESSAO', 'SESSION') : text;
  };

  const results = useMemo(() => {
    const term = slug(query.trim());
    if (term.length < 2) return [];
    const has = (text: string) => slug(text).includes(term);
    const guides = GUIDES.filter(guide =>
      has(
        [
          guide.title[lang],
          guide.lead[lang],
          ...guide.blocks.map(block =>
            block.kind === 'code' ? block.code : block.kind === 'table' ? block.rows[lang].join(' ') : block.text[lang],
          ),
        ].join(' '),
      ),
    ).map(guide => ({ href: `/docs/${guide.id}`, title: guide.title[lang], detail: guide.group[lang] }));
    const routes = ENDPOINTS.filter(endpoint => has(`${endpoint.key} ${summaryOf(endpoint, lang)}`)).map(endpoint => ({
      href: `/docs/api/${endpoint.tag}#${slug(endpoint.key)}`,
      title: summaryOf(endpoint, lang),
      detail: endpoint.key,
    }));
    return [...guides, ...routes].slice(0, 12);
  }, [query, lang]);

  const go = (href: string) => (event: MouseEvent) => {
    // A modified click keeps its usual meaning (new tab, new window).
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const [pathname, hash = ''] = href.split('#');
    window.history.pushState(null, '', `${pathname}${window.location.search}${hash ? `#${hash}` : ''}`);
    setPage(pageOf(pathname));
    setAnchor(hash);
    setQuery('');
    setMenuOpen(false);
    if (!hash) window.scrollTo(0, 0);
  };

  const changeLang = (value: Lang) => {
    window.history.replaceState(null, '', `${window.location.pathname}${value === 'en' ? '?lang=en' : ''}`);
    setLang(value);
  };

  useEffect(() => {
    const onPop = () => {
      setPage(pageOf(window.location.pathname));
      setAnchor(window.location.hash.slice(1));
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const title = page.guide ? page.guide.title[lang] : TAGS[page.tag as string][lang];

  useEffect(() => {
    document.title = `${title} | Zappro`;
    if (!anchor) return;
    // The page is drawn after the browser has looked for the anchor, so a shared link scrolls here.
    const target = document.getElementById(anchor);
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.scrollIntoView();
  }, [title, anchor]);

  const tags = Object.keys(TAGS);
  const order = [...GUIDES.map(guide => `/docs/${guide.id}`), ...tags.map(tag => `/docs/api/${tag}`)];
  const nameOf = (href: string) => {
    const found = pageOf(href);
    return found.guide ? found.guide.title[lang] : TAGS[found.tag as string][lang];
  };
  const position = order.indexOf(page.path);
  const headings = page.guide?.blocks.flatMap(block => (block.kind === 'h' ? [block.text[lang]] : [])) ?? [];
  const routes = ENDPOINTS.filter(endpoint => endpoint.tag === page.tag);
  const groups = [...new Set(GUIDES.map(guide => guide.group[lang]))];

  const link = (href: string, label: string, Icon?: LucideIcon) => (
    <a key={href} href={href} onClick={go(href)} aria-current={page.path === href ? 'page' : undefined}>
      {Icon && <Icon size={16} aria-hidden="true" />}
      {label}
    </a>
  );

  return (
    <div className="api-docs" lang={lang === 'pt' ? 'pt-BR' : 'en'} dir="ltr">
      <header>
        <button
          type="button"
          className="api-docs-menu"
          aria-label={words.menu}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(open => !open)}
        >
          {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </button>
        <a className="api-docs-brand" href="/docs" onClick={go('/docs')}>
          <img src="/favicon.svg" alt="" width={30} height={30} />
          <span>Zappro</span>
          <small>{words.title}</small>
        </a>
        <div className="api-docs-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={words.search}
            aria-label={words.search}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => event.key === 'Escape' && setQuery('')}
          />
          <kbd>Ctrl K</kbd>
          {query.trim().length >= 2 && (
            <div className="api-docs-results">
              {results.length === 0 && <p>{words.nothing}</p>}
              {results.map(result => (
                <a key={result.href} href={result.href} onClick={go(result.href)}>
                  <span>{result.title}</span>
                  <small>{result.detail}</small>
                </a>
              ))}
            </div>
          )}
        </div>
        <div className="api-docs-lang">
          {(['pt', 'en'] as const).map(value => (
            <button key={value} type="button" aria-pressed={lang === value} onClick={() => changeLang(value)}>
              {value.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="api-docs-tabs">
          <a href="/docs/inicio" onClick={go('/docs/inicio')} aria-current={page.guide ? 'true' : undefined}>
            {words.guides}
          </a>
          <a href="/docs/api/sessions" onClick={go('/docs/api/sessions')} aria-current={page.tag ? 'true' : undefined}>
            {words.api}
          </a>
        </div>
      </header>

      <nav className={menuOpen ? 'open' : undefined} aria-label={words.title}>
        {page.guide ? (
          groups.map(group => (
            <div key={group}>
              <p>{group}</p>
              {GUIDES.filter(guide => guide.group[lang] === group).map(guide =>
                link(`/docs/${guide.id}`, guide.title[lang], ICONS[guide.id]),
              )}
            </div>
          ))
        ) : (
          <div>
            <p>{words.api}</p>
            {tags.map(tag => link(`/docs/api/${tag}`, TAGS[tag][lang]))}
          </div>
        )}
      </nav>

      <main>
        <article key={`${page.path}-${lang}`}>
          <p className="api-docs-eyebrow">{page.guide ? page.guide.group[lang] : words.api}</p>
          <h1>{title}</h1>
          {page.guide ? (
            <>
              <p className="api-docs-lead">{page.guide.lead[lang]}</p>
              {page.guide.blocks.map((block, index) => (
                <GuideBlock key={index} block={block} lang={lang} fill={fill} />
              ))}
            </>
          ) : (
            <>
              <p className="api-docs-lead">
                <Info size={16} aria-hidden="true" /> {routes.length} {words.routes}
              </p>
              {routes.map(endpoint => (
                <EndpointCard key={endpoint.key} endpoint={endpoint} lang={lang} fill={fill} />
              ))}
            </>
          )}
        </article>
        <div className="api-docs-pager">
          {position > 0 && (
            <a href={order[position - 1]} onClick={go(order[position - 1])}>
              <small>
                <ArrowLeft size={14} aria-hidden="true" /> {words.previous}
              </small>
              {nameOf(order[position - 1])}
            </a>
          )}
          {position < order.length - 1 && (
            <a className="next" href={order[position + 1]} onClick={go(order[position + 1])}>
              <small>
                {words.next} <ArrowRight size={14} aria-hidden="true" />
              </small>
              {nameOf(order[position + 1])}
            </a>
          )}
        </div>
      </main>

      {headings.length > 0 && (
        <aside aria-label={words.onPage}>
          <p>{words.onPage}</p>
          {headings.map(heading => (
            <a key={heading} href={`#${slug(heading)}`}>
              {heading}
            </a>
          ))}
        </aside>
      )}
    </div>
  );
}
