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

test('menu agrupado, módulo futuro sem dados e breadcrumb', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav.getByText('Gestão contratual')).toBeVisible();

  await nav
    .getByRole('link', { name: /Ordens de serviço/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/modulos\/ordens-servico$/);
  await expect(page.getByRole('heading', { name: 'Módulo em desenvolvimento' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Você está em' }).getByText('Ordens de serviço'),
  ).toBeVisible();

  await page.goto('/modulos/nao-existe');
  await expect(page.getByText(/404|não encontrada/i).first()).toBeVisible();
});

test('menu recolhe, mantém a escolha e o tema alterna', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  await page.getByRole('button', { name: 'Recolher menu' }).click();
  await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible();
  // os links continuam acessíveis pelo nome com o menu recolhido
  await expect(
    page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('link', { name: 'Painel' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Expandir menu' }).click();

  await page.getByRole('radio', { name: 'Escuro' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('radio', { name: 'Claro' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});
