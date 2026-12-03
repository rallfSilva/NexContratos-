import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

async function pickContract(page: Page, number: string) {
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract.locator('option', { hasText: number }).first().getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  // Os editores de itens só guardam o que foi digitado depois de hidratados.
  await page.waitForLoadState('networkidle');
}

const suffix = Date.now().toString().slice(-6);
const commitmentNumber = `2026NE${suffix}`;
const invoiceNumber = `E2E${suffix}`;

test.describe.configure({ mode: 'serial' });

let invoiceUrl = '';

test('financeiro registra o empenho e lança um reforço', async ({ page }) => {
  await signIn(page, FINANCEIRO);
  await page.goto('/financeiro/empenhos');
  await page.getByRole('link', { name: 'Novo empenho' }).click();
  await pickContract(page, '014/2026');

  // Natureza da despesa fora do formato é recusada.
  await page.getByLabel('Número do empenho *').fill(commitmentNumber);
  await page.getByLabel('Valor inicial (R$) *').fill('50.000,00');
  await page.getByLabel('Natureza da despesa').fill('339039');
  await page.getByRole('button', { name: 'Registrar empenho' }).click();
  await expect(page.getByText('Revise os campos destacados.')).toBeVisible();

  await page.getByLabel('Natureza da despesa').fill('3.3.90.30');
  await page.getByRole('button', { name: 'Registrar empenho' }).click();
  await expect(page.getByText('Empenho registrado.')).toBeVisible();
  await expect(page.getByRole('heading', { name: `Empenho ${commitmentNumber}` })).toBeVisible();

  await page.getByRole('button', { name: 'Lançar movimento' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Valor/).fill('1.000,00');
  await dialog
    .getByLabel(/^Justificativa/)
    .fill('Reforço para cobrir o aumento de alunos atendidos.');
  await dialog.getByRole('button', { name: 'Lançar' }).click();
  await expect(page.getByText('Reforço lançado.')).toBeVisible();
  await expect(page.getByText(/R\$\s51\.000,00/).first()).toBeVisible();

  await page.goto(`/financeiro/empenhos?q=${commitmentNumber}`);
  await expect(page.getByRole('link', { name: commitmentNumber })).toBeVisible();
});

test('financeiro registra a nota e a encaminha para atesto', async ({ page }) => {
  await signIn(page, FINANCEIRO);
  await page.goto('/financeiro/notas');
  await page.getByRole('link', { name: 'Registrar nota' }).click();
  await pickContract(page, '014/2026');

  await page.getByLabel(/^Número/).fill(invoiceNumber);
  await page.getByLabel('Valor bruto (R$) *').fill('10.000,00');
  await page.getByRole('button', { name: 'Registrar nota' }).click();
  await expect(page.getByText('Nota registrada.', { exact: false })).toBeVisible();
  invoiceUrl = page.url().split('?')[0]!;

  await page.getByRole('button', { name: 'Iniciar conferência' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Conferência iniciada.')).toBeVisible();

  await page.getByRole('button', { name: 'Encaminhar para atesto' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Nota encaminhada para atesto', { exact: false })).toBeVisible();
  // Quem registra a nota não atesta.
  await expect(page.getByRole('button', { name: 'Atestar ou devolver' })).toHaveCount(0);
});

test('gestor designado atesta a nota', async ({ page }) => {
  await signIn(page, GESTOR);
  await page.goto(invoiceUrl);
  await page.getByRole('button', { name: 'Atestar ou devolver' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/^Valor atestado/)).toHaveValue('10.000,00');
  await dialog
    .getByLabel(/^Manifestação/)
    .fill('Gêneros entregues nas escolas conforme as guias conferidas.');
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Nota atestada. Está apta à liquidação.')).toBeVisible();
});
