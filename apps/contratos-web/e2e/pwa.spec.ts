import { expect, test } from '@playwright/test';

/**
 * PWA (fase 13, entrega 7): manifesto válido, service worker registrado, cache só da casca e
 * página "sem conexão". Não precisa de login: as rotas da casca são públicas.
 */
test.use({ viewport: { width: 360, height: 740 } });

test('instala como PWA e mostra a página sem conexão, sem guardar dados', async ({
  page,
  context,
}) => {
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/', lang: 'pt-BR' });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(
    expect.arrayContaining(['192x192', '512x512']),
  );

  await page.goto('/offline');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // O contexto de teste é anônimo; esse aviso é do navegador de teste, não do app.
  const errors = installabilityErrors.filter((e) => e.errorId !== 'in-incognito');
  expect(errors, JSON.stringify(errors)).toEqual([]);

  const cached = await page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) {
      for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
    }
    return out;
  });
  expect(
    cached.every(
      (p) => p === '/offline' || p === '/manifest.webmanifest' || p.startsWith('/icons/'),
    ),
  ).toBe(true);

  await context.setOffline(true);
  await page.goto('/contratos').catch(() => undefined);
  await expect(page.getByRole('heading', { name: 'Sem conexão' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
