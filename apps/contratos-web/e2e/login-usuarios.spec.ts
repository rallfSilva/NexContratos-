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

test('rota protegida redireciona para a tela de entrada', async ({ page }) => {
  await page.goto('/usuarios');
  await expect(page).toHaveURL(/\/entrar/);
  await expect(page.getByRole('heading', { name: 'NexContratos' })).toBeVisible();
});

test('login → tela de usuários (autoridade competente)', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');

  await expect(page.getByTestId('tenant-name')).toContainText('Exemplo do Norte');
  await expect(page.getByTestId('user-name')).toContainText('Paulo');

  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('link', { name: 'Usuários' })
    .click();
  await expect(page).toHaveURL(/\/usuarios$/);
  await expect(page.getByRole('heading', { name: 'Usuários' })).toBeVisible();

  const table = page.getByRole('table', { name: 'Usuários do órgão' });
  await expect(table.getByText('Ana Administradora')).toBeVisible();
  // o alcance do perfil aparece junto do perfil
  const sara = table.getByRole('row', { name: /Sara/ });
  await expect(sara).toContainText('Fiscal setorial · UBS Centro');
  // dados de outro órgão nunca aparecem
  await expect(page.getByText('Sílvio')).toHaveCount(0);

  await page.getByLabel('Buscar por nome ou e-mail').fill('gabriela');
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(table.getByText('Gabriela Gestora')).toBeVisible();
  await expect(table.getByText('Ana Administradora')).toHaveCount(0);

  // sair encerra a sessão
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar/);
  await page.goto('/usuarios');
  await expect(page).toHaveURL(/\/entrar/);
});

test('o menu e as telas respeitam o perfil (fiscal técnico)', async ({ page }) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await expect(page.getByTestId('tenant-name')).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav.getByRole('link', { name: 'Painel' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Usuários' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Auditoria' })).toHaveCount(0);

  // mesmo digitando o endereço, a API nega e a tela explica
  await page.goto('/usuarios');
  await expect(page.getByRole('alert').filter({ hasText: 'não tem permissão' })).toBeVisible();
});

test('quem tem vínculo em dois órgãos escolhe o órgão', async ({ page }) => {
  await signIn(page, 'consulta@norte.exemplo.invalid');
  await expect(page).toHaveURL(/\/orgao/);
  await page.getByRole('button', { name: /Exemplo do Sul/ }).click();
  await expect(page.getByTestId('tenant-name')).toContainText('Exemplo do Sul');
});

test('administrador passa pela verificação em duas etapas (MFA)', async ({ page }) => {
  await signIn(page, 'admin@norte.exemplo.invalid');
  await expect(page.locator('#totp, input[name=totp]')).toBeVisible();
});
