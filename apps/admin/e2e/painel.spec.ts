import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/entrar/);
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
}

test('rota protegida redireciona para a entrada do painel', async ({ page }) => {
  await page.goto('/clientes');
  await expect(page).toHaveURL(/\/entrar/);
  await expect(page.getByRole('heading', { name: 'Painel NexMind' })).toBeVisible();
});

test('equipe NexMind vê clientes, detalhe com módulos e planos', async ({ page }) => {
  await signIn(page, 'suporte@nexmind.invalid');
  await expect(page.getByTestId('platform-user')).toContainText('Suporte');

  await page.getByRole('link', { name: 'Clientes' }).first().click();
  const table = page.getByRole('table', { name: 'Clientes da plataforma' });
  await expect(table.getByText('Exemplo do Norte')).toBeVisible();
  await expect(table.getByText('Exemplo do Sul')).toBeVisible();

  await table.getByRole('link', { name: /Exemplo do Norte/ }).click();
  await expect(page.getByRole('heading', { name: /Exemplo do Norte/ })).toBeVisible();
  const modules = page.getByRole('table', { name: 'Módulos do cliente' });
  await expect(modules.getByText('contracts.inspection')).toBeVisible();

  await page.getByRole('link', { name: 'Planos e módulos' }).first().click();
  await expect(page.getByText('[FICTÍCIO] Essencial')).toBeVisible();

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar/);
});

test('servidor de um órgão cliente não entra no painel', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  await expect(page).toHaveURL(/\/acesso-negado/);
  await expect(
    page.getByRole('alert').filter({ hasText: 'não faz parte da equipe NexMind' }),
  ).toBeVisible();
});

test('superadministrador passa pela verificação em duas etapas (MFA)', async ({ page }) => {
  await signIn(page, 'plataforma@nexmind.invalid');
  await expect(page.locator('#totp, input[name=totp]')).toBeVisible();
});
