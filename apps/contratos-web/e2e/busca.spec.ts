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

test('busca global pelo cabeçalho respeita o perfil e o órgão', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  await page.keyboard.press('Control+k');
  const input = page.getByRole('searchbox', { name: 'Buscar no NexContratos' });
  await expect(input).toBeFocused();
  await input.fill('ana');
  await input.press('Enter');

  await expect(page).toHaveURL(/\/busca\?q=ana/);
  const users = page.getByRole('list', { name: 'Resultados em Usuários' });
  await expect(users.getByText('Ana Administradora')).toBeVisible();
  await expect(page.getByText('sul.exemplo')).toHaveCount(0);
  await expect(page.getByText(/Ainda não pesquisáveis/)).toContainText('Contratos');
});

test('perfil sem acesso a usuários não vê esse grupo', async ({ page }) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await page.goto('/busca?q=ana');
  await expect(page.getByRole('list', { name: 'Resultados em Usuários' })).toHaveCount(0);
});
