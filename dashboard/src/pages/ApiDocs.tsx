import { useEffect, useState } from 'react';
import { GUIDES, type Block, type Lang } from '../docs/guides';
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

const GROUPS: Record<string, Record<Lang, string>> = {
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
  calls: { pt: 'Ligações', en: 'Calls' },
  search: { pt: 'Pesquisa', en: 'Search' },
  health: { pt: 'Saúde do serviço', en: 'Health' },
};

const WORDS = {
  pt: {
    title: 'Documentação da API',
    reference: 'Todas as rotas',
    body: 'Corpo',
    query: 'Filtros',
    required: 'obrigatório',
  },
  en: { title: 'API documentation', reference: 'All routes', body: 'Body', query: 'Query', required: 'required' },
};

function renderBlock(block: Block, lang: Lang, base: string, index: number) {
  const fill = (value: string) => {
    const text = value.replaceAll('{base}', base);
    // The samples are written once; their placeholders read in the chosen language.
    return lang === 'en' ? text.replaceAll('SUA_CHAVE', 'YOUR_KEY').replaceAll('SESSAO', 'SESSION') : text;
  };
  if (block.kind === 'code') {
    return (
      <pre key={index} dir="ltr">
        <code>{fill(block.code)}</code>
      </pre>
    );
  }
  if (block.kind === 'table') {
    return (
      <div key={index} className="api-docs-scroll">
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
  return (
    <p key={index} className={block.kind === 'note' ? 'api-docs-note' : undefined}>
      {fill(block.text[lang])}
    </p>
  );
}

function EndpointRow({ endpoint, lang }: { endpoint: Endpoint; lang: Lang }) {
  const [method, path] = endpoint.key.split(' ');
  const summary = lang === 'pt' ? (summariesPt as Record<string, string>)[endpoint.key] : endpoint.summary;
  const words = WORDS[lang];
  return (
    <details>
      <summary>
        <span className={`api-docs-method m-${method.toLowerCase()}`}>{method}</span>
        <code dir="ltr">{path}</code>
        <span className="api-docs-summary">{summary}</span>
      </summary>
      {endpoint.query && (
        <p>
          <strong>{words.query}:</strong> <code>{endpoint.query.join(', ')}</code>
        </p>
      )}
      {endpoint.fields && (
        <>
          <p>
            <strong>{words.body}:</strong>
          </p>
          <ul>
            {endpoint.fields.map(field => (
              <li key={field.name}>
                <code>{field.name}</code> ({field.type}
                {field.values ? `: ${field.values.join(' | ')}` : ''}
                {field.required ? `, ${words.required}` : ''})
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}

/** The public API guide at /docs: no sign-in, no calls to the API, nothing about this installation's data. */
export default function ApiDocs() {
  const [lang, setLang] = useState<Lang>(() =>
    new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'pt',
  );
  const base = window.location.origin;
  const endpoints = reference as Endpoint[];

  useEffect(() => {
    document.title = `${WORDS[lang].title} | Zappro`;
    // The page is drawn after the browser has looked for the anchor, so a shared link scrolls here.
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [lang]);

  return (
    <div className="api-docs" lang={lang === 'pt' ? 'pt-BR' : 'en'} dir="ltr">
      <header>
        <img src="/favicon.svg" alt="" width={32} height={32} />
        <h1>Zappro · {WORDS[lang].title}</h1>
        <div className="api-docs-lang">
          {(['pt', 'en'] as const).map(value => (
            <button key={value} type="button" aria-pressed={lang === value} onClick={() => setLang(value)}>
              {value === 'pt' ? 'Português' : 'English'}
            </button>
          ))}
        </div>
      </header>
      <nav aria-label={WORDS[lang].title}>
        {GUIDES.map(guide => (
          <a key={guide.id} href={`#${guide.id}`}>
            {guide.title[lang]}
          </a>
        ))}
        <a href="#rotas">{WORDS[lang].reference}</a>
      </nav>
      <main>
        {GUIDES.map(guide => (
          <section key={guide.id} id={guide.id}>
            <h2>{guide.title[lang]}</h2>
            {guide.blocks.map((block, index) => renderBlock(block, lang, base, index))}
          </section>
        ))}
        <section id="rotas">
          <h2>{WORDS[lang].reference}</h2>
          {Object.entries(GROUPS).map(([tag, names]) => (
            <div key={tag}>
              <h3>{names[lang]}</h3>
              {endpoints
                .filter(endpoint => endpoint.tag === tag)
                .map(endpoint => (
                  <EndpointRow key={endpoint.key} endpoint={endpoint} lang={lang} />
                ))}
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
