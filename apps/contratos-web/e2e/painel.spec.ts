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

test('painel mostra indicadores reais e os contratuais sem números', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  const core = page.getByTestId('core-indicators');
  await expect(core.getByText('Usuários ativos')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Atenção do gestor' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Últimas movimentações' })).toBeVisible();

  const contracts = page.getByTestId('contract-indicators');
  await expect(contracts.getByText('Total de contratos')).toBeVisible();
  await expect(contracts).not.toContainText(/\d/);

  await core.getByRole('link', { name: /Usuários ativos/ }).click();
  await expect(page).toHaveURL(/\/usuarios\?situacao=active/);
});

test('fiscal não vê indicadores de usuários', async ({ page }) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await expect(page.getByRole('heading', { name: 'Últimas movimentações' })).toBeVisible();
  await expect(page.getByText('Usuários ativos')).toHaveCount(0);
});

test('minha área mostra os dados do próprio usuário', async ({ page }) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('link', { name: 'Minha área' })
    .click();
  await expect(page).toHaveURL(/\/minha-area$/);
  await expect(page.getByRole('heading', { name: 'Minha área', level: 1 })).toBeVisible();
  await expect(page.getByTestId('my-profile')).toContainText(
    'fiscal.tecnico@norte.exemplo.invalid',
  );
  await expect(page.getByTestId('my-unavailable')).toContainText(
    'Contratos sob sua responsabilidade',
  );
});
