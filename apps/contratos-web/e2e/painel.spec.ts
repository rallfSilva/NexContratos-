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

  // contratos: os indicadores com dados vêm do banco; os de módulos futuros ficam sem número
  const available = page.getByTestId('contract-indicators-available');
  await expect(available.getByText('Contratos vigentes', { exact: true })).toBeVisible();
  await expect(available.getByText('Valor global contratado')).toBeVisible();
  await expect(available.getByText('Valor atualizado')).toBeVisible();

  // panorama com dados reais: por secretaria, por situação e evolução mensal
  await expect(page.getByRole('heading', { name: 'Panorama dos contratos' })).toBeVisible();
  await expect(page.getByTestId('overview-secretariats')).toContainText('R$');
  await expect(page.getByTestId('overview-status')).toContainText('Vigente');
  await expect(page.getByTestId('overview-monthly')).toBeVisible();
  await page.getByText('Ver os números em tabela').click();
  await expect(page.getByRole('table', { name: 'Evolução mensal dos contratos' })).toBeVisible();
  const pending = page.getByTestId('contract-indicators');
  await expect(pending.getByText('Valor pago')).toBeVisible();
  await expect(pending).not.toContainText('R$');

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
  await expect(page.getByTestId('my-assignments')).toContainText('014/2026');
  await expect(page.getByTestId('my-unavailable')).toContainText('Fiscalizações atribuídas');
});
