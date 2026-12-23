// A Zernio-backed session (the official Meta WhatsApp Cloud API, see docs/33-zernio-official-engine.md)
// shows an "Official" badge beside its name, and the create form posts its account id/API key as
// config.engine='zernio' rather than opening the QR flow.
import '../test-helpers/register-hooks.ts';
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type RTL = typeof import('@testing-library/react');

let rtl: RTL;
let Sessions: typeof import('./Sessions.tsx').Sessions;
let RoleProvider: typeof import('../components/RoleProvider.tsx').RoleProvider;
let ToastProvider: typeof import('../components/Toast.tsx').ToastProvider;
let queryClient: QueryClient | undefined;

const ZERNIO_SESSION = {
  id: 'sess-zernio',
  name: 'official-number',
  status: 'ready',
  engineLoaded: true,
  engine: 'zernio',
  zernioWebhookUrl: 'https://api.example.com/api/zernio-webhook/sess-zernio',
  phone: '15550002222',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const DEFAULT_SESSION = {
  id: 'sess-default',
  name: 'unofficial-number',
  status: 'ready',
  engineLoaded: true,
  phone: '15550001111',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
let sessionList: unknown[] = [ZERNIO_SESSION, DEFAULT_SESSION];
let lastCreateBody: unknown;

before(async () => {
  const { installJsdomGlobals } = await import('../test-helpers/jsdom.ts');
  await installJsdomGlobals();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    if (path === '/api/sessions' && init?.method === 'POST') {
      lastCreateBody = JSON.parse(String(init.body));
      return Promise.resolve(
        new Response(JSON.stringify({ ...DEFAULT_SESSION, id: 'sess-new', name: 'created-one' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    const body = path === '/api/sessions' ? sessionList : { message: 'unstubbed' };
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: path === '/api/sessions' ? 200 : 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as typeof fetch;
  const { i18nReady } = await import('../i18n/index.ts');
  await i18nReady;
  rtl = await import('@testing-library/react');
  ({ RoleProvider } = await import('../components/RoleProvider.tsx'));
  ({ ToastProvider } = await import('../components/Toast.tsx'));
  ({ Sessions } = await import('./Sessions.tsx'));
});

afterEach(() => {
  rtl.cleanup();
  window.sessionStorage.clear();
  sessionList = [ZERNIO_SESSION, DEFAULT_SESSION];
  lastCreateBody = undefined;
  queryClient?.clear();
  queryClient = undefined;
});

function renderSessions() {
  window.sessionStorage.setItem('openwa_user_role', 'admin');
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 1_000 } } });
  return rtl.render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(RoleProvider, null, createElement(ToastProvider, null, createElement(Sessions))),
    ),
  );
}

test('a zernio-engine session shows the Official badge; an ordinary session shows none', async () => {
  const { screen } = rtl;
  renderSessions();
  const zernioCard = (await screen.findByText('official-number')).closest('.session-card')!;
  const defaultCard = (await screen.findByText('unofficial-number')).closest('.session-card')!;

  assert.ok(rtl.within(zernioCard as HTMLElement).getByText('Official'));
  assert.equal(rtl.within(defaultCard as HTMLElement).queryByText('Official'), null);
});

test('a zernio session with a registered webhook shows its URL; an ordinary session shows nothing', async () => {
  const { screen } = rtl;
  renderSessions();
  const zernioCard = (await screen.findByText('official-number')).closest('.session-card')!;
  const defaultCard = (await screen.findByText('unofficial-number')).closest('.session-card')!;

  assert.equal(rtl.within(zernioCard as HTMLElement).queryByText(/zernio-webhook/), null);
  rtl.fireEvent.click(rtl.within(zernioCard as HTMLElement).getByRole('button', { name: /^Actions for / }));
  rtl.fireEvent.click(rtl.within(zernioCard as HTMLElement).getByRole('button', { name: 'View' }));
  const dialog = await screen.findByRole('dialog');
  assert.ok(rtl.within(dialog).getByText('https://api.example.com/api/zernio-webhook/sess-zernio'));

  assert.equal(rtl.within(defaultCard as HTMLElement).queryByText(/zernio-webhook/), null);
});

test('a zernio session with no webhook URL yet (auto-registration skipped/failed) shows no webhook block', async () => {
  const { screen } = rtl;
  sessionList = [{ ...ZERNIO_SESSION, zernioWebhookUrl: null }, DEFAULT_SESSION];
  renderSessions();
  const zernioCard = (await screen.findByText('official-number')).closest('.session-card')!;

  assert.equal(rtl.within(zernioCard as HTMLElement).queryByText(/zernio-webhook/), null);
});

test('creating a Zernio session posts config.engine=zernio with the account id and API key, not a proxy', async () => {
  const { screen, fireEvent } = rtl;
  renderSessions();
  await screen.findByText('official-number');

  fireEvent.click(screen.getByRole('button', { name: 'New Session' }));
  fireEvent.change(await screen.findByLabelText('Session Name'), { target: { value: 'novo-oficial' } });
  fireEvent.change(screen.getByLabelText('Engine'), { target: { value: 'zernio' } });
  fireEvent.change(await screen.findByLabelText('Zernio account ID'), { target: { value: 'acc-123' } });
  fireEvent.change(screen.getByLabelText('Zernio API key'), { target: { value: 'key-abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));

  await screen.findByText('created-one');
  assert.deepEqual(lastCreateBody, {
    name: 'novo-oficial',
    config: { engine: 'zernio', zernioAccountId: 'acc-123', zernioApiKey: 'key-abc' },
  });
});
