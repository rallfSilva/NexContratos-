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

test('minhas tarefas e fluxos de trabalho abrem pelo menu', async ({ page }) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await nav.getByRole('link', { name: 'Minhas tarefas' }).click();
  await expect(page.getByRole('heading', { name: 'Minhas tarefas', level: 1 })).toBeVisible();

  await nav.getByRole('link', { name: 'Fluxos de trabalho' }).click();
  await expect(page.getByRole('heading', { name: 'Fluxos de trabalho', level: 1 })).toBeVisible();
  await page.goto('/fluxos?aba=modelos');
  await expect(page.getByRole('heading', { name: 'Fluxos de trabalho', level: 1 })).toBeVisible();
});

test('central de relatórios, construtor com prévia e painel de governança', async ({ page }) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await nav.getByRole('link', { name: 'Central de relatórios' }).click();
  await expect(
    page.getByRole('heading', { name: 'Central de relatórios', level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId('report-catalog')).toBeVisible();

  await page.goto('/inteligencia/relatorios/construtor');
  await page.getByRole('button', { name: 'Ver prévia' }).click();
  await expect(page.getByText(/^\d+ linha\(s\)/)).toBeVisible();

  await page.goto('/inteligencia/relatorios/agendamentos');
  await expect(
    page.getByRole('heading', { name: 'Modelos e agendamentos', level: 1 }),
  ).toBeVisible();

  await nav.getByRole('link', { name: 'Visão de governança' }).click();
  await expect(page.getByTestId('governance-dashboard')).toContainText('Relatórios emitidos');
});
