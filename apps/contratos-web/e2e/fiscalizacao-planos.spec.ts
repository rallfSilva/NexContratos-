import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

async function selectByText(page: Page, label: string, text: string) {
  const select = page.getByLabel(label, { exact: true });
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

const suffix = Date.now().toString().slice(-6);

test.describe.configure({ mode: 'serial' });

let planUrl = '';

test('fiscal elabora o plano e envia; o gestor aprova', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/planos');
  await page.getByRole('link', { name: 'Novo plano' }).click();
  await selectByText(page, 'Contrato', '014/2026');
  await page.getByRole('button', { name: 'Continuar' }).click();

  await page.getByLabel(/^Título do plano/).fill(`Plano da merenda E2E ${suffix}`);
  await page.getByLabel(/^Objetivos/).fill('Verificar a qualidade e a pontualidade das entregas.');
  await page.getByLabel(/^Escopo/).fill('Entregas nas escolas da rede municipal.');
  const fiscalRow = page.getByLabel(/Responsabilidade de .*Fiscal técnico/);
  await page.getByRole('checkbox', { name: /Fiscal técnico/ }).check();
  await fiscalRow.fill('Conferir as entregas');
  await page.getByRole('button', { name: 'Criar plano' }).click();
  await expect(page.getByText('Plano criado.')).toBeVisible();
  planUrl = page.url().split('?')[0]!;
  await expect(page.getByText('Conferir as entregas')).toBeVisible();

  await page.getByRole('button', { name: 'Enviar para aprovação' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Versão enviada para aprovação do gestor.')).toBeVisible();
  // Quem elabora não aprova.
  await expect(page.getByRole('button', { name: 'Aprovar' })).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, GESTOR);
  await page.goto(planUrl);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByText('Versão aprovada.')).toBeVisible();
  await expect(page.getByText('Vigente', { exact: true })).toBeVisible();
});

test('área de contratos cria roteiro, inclui perguntas e publica', async ({ page }) => {
  await signIn(page, CONTRATOS);
  await page.goto('/fiscalizacao/roteiros');
  await page.getByRole('button', { name: 'Novo roteiro' }).click();
  await page.getByRole('dialog').getByLabel(/^Nome/).fill(`Roteiro E2E ${suffix}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Criar' }).click();
  await expect(page.getByText('Roteiro criado.')).toBeVisible();

  await page.getByRole('button', { name: 'Incluir pergunta' }).click();
  await page.getByRole('button', { name: 'Incluir pergunta' }).click();
  const questions = page.getByLabel('Pergunta *', { exact: true });
  await questions.nth(0).fill('O uniforme está completo?');
  await questions.nth(1).fill('Quantidade de funcionários presentes');
  await page.getByLabel('Tipo de resposta').nth(1).selectOption('number');
  await page.getByLabel('Unidade').fill('pessoas');
  await page.getByRole('button', { name: 'Descer a pergunta 1' }).click();
  await page.getByRole('button', { name: 'Salvar perguntas' }).click();
  await expect(page.getByText('Perguntas salvas no rascunho.')).toBeVisible();
  await expect(page.getByLabel('Pergunta *', { exact: true }).first()).toHaveValue(
    'Quantidade de funcionários presentes',
  );

  await page.getByRole('button', { name: 'Publicar rascunho' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publicar' }).click();
  await expect(page.getByText('Versão publicada.')).toBeVisible();
  await expect(page.getByText('1. Quantidade de funcionários presentes')).toBeVisible();
  await expect(page.getByText('Numérico (pessoas)')).toBeVisible();
});
