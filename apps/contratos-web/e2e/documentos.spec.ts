import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeVisible();
}

test('central documental, repositório com pesquisa e detalhe com abas', async ({ page }) => {
  await signIn(page, 'admin@norte.exemplo.invalid');
  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('link', { name: 'Gestão documental' })
    .click();
  await expect(page.getByRole('heading', { name: 'Gestão documental', level: 1 })).toBeVisible();
  await expect(page.getByTestId('docs-stats')).toContainText('Documentos ativos');

  await page.goto('/documentos/repositorio');
  await expect(page.getByRole('heading', { name: 'Repositório de documentos' })).toBeVisible();
  const list = page.getByTestId('docs-list');
  await expect(list).toBeVisible();
  await list.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/documentos\/[0-9a-f-]{36}/);
  const tabs = page.getByRole('navigation', { name: 'Abas do documento' });
  await tabs.getByRole('link', { name: 'Versões' }).click();
  await expect(page.getByRole('heading', { name: 'Versões' })).toBeVisible();
  await tabs.getByRole('link', { name: 'Processamento' }).click();
  await expect(page.getByRole('heading', { name: 'Extração de texto e campos' })).toBeVisible();
});

test('calendário institucional mostra os feriados nacionais do ano', async ({ page }) => {
  await signIn(page, 'admin@norte.exemplo.invalid');
  await page.goto('/calendario?ano=2026');
  await expect(page.getByRole('heading', { name: 'Calendário institucional' })).toBeVisible();
  await expect(page.getByTestId('calendar-list')).toContainText('25/12/2026');
});
