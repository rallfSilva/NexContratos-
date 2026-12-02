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

test('central de notificações abre pelo sino e filtra por situação e categoria', async ({
  page,
}) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await page.getByTestId('notifications-bell').click();
  await expect(page).toHaveURL(/\/notificacoes$/);
  await expect(page.getByRole('heading', { name: 'Notificações', level: 1 })).toBeVisible();

  await page.getByLabel('Situação').selectOption('unread');
  await page.getByLabel('Categoria').selectOption('seguranca');
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page).toHaveURL(/status=unread/);
  await expect(page).toHaveURL(/categoria=seguranca/);
  // sem dados fictícios: a lista mostra o que existe ou o estado vazio
  await expect(
    page
      .getByRole('list', { name: 'Lista de notificações' })
      .or(page.getByText(/Nenhuma notificação/)),
  ).toBeVisible();
});
