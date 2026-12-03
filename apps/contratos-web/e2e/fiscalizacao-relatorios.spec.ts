import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const OUTRO_FISCAL = 'fiscal.adm@norte.exemplo.invalid';

// O brasão (tela de configurações) é coberto no teste de integração da API: o administrador
// do ambiente de desenvolvimento exige MFA, o que impede o login automatizado.

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

test.describe.configure({ mode: 'serial' });

let reportUrl = '';
let code = '';

test('fiscal emite o relatório consolidado e baixa o PDF', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/relatorios');
  await page.getByRole('link', { name: 'Emitir relatório' }).click();
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract
    .locator('option', { hasText: '014/2026' })
    .first()
    .getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tipo de relatório').selectOption('consolidado');
  await page.getByRole('button', { name: 'Emitir relatório' }).click();

  await expect(
    page.getByRole('heading', { name: /Relatório consolidado do contrato/ }),
  ).toBeVisible();
  reportUrl = page.url();
  await expect(page.getByRole('link', { name: 'Baixar PDF' })).toBeVisible({ timeout: 90_000 });
  code = (await page.locator('dd .font-mono').first().textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);

  const href = await page.getByRole('link', { name: 'Baixar PDF' }).getAttribute('href');
  const pdf = await page.request.get(href!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('o código confere o relatório emitido', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/relatorios/verificar');
  await page.getByLabel('Código de verificação').fill('abc');
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByText('Código em formato inválido.', { exact: false })).toBeVisible();

  await page.getByLabel('Código de verificação').fill(code.toLowerCase());
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByText(/^Relatório autêntico:/)).toBeVisible();

  await page.getByLabel('Código de verificação').fill('AAAA-BBBB-CCCC-DDDD');
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(
    page.getByText('Nenhum relatório emitido com este código', { exact: false }),
  ).toBeVisible();
});

test('fiscal de outro contrato não abre o relatório', async ({ page }) => {
  await signIn(page, OUTRO_FISCAL);
  await page.goto(reportUrl);
  await expect(page.getByText('Não foi possível carregar esta tela.')).toBeVisible();
  const pdf = await page.request.get(`${reportUrl}/arquivo`);
  expect(pdf.status()).toBe(404);
});
