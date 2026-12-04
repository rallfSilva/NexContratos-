import { expect, test, type Page } from '@playwright/test';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const TESOURARIA = 'tesouraria@norte.exemplo.invalid';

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

/** Confirmação depois de salvar (o mesmo texto pode aparecer no registro da conferência). */
const flash = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

const suffix = Date.now().toString().slice(-6);
const commitmentNumber = `2026NE${suffix}`;
const invoiceNumber = `E2E${suffix}`;

test.describe.configure({ mode: 'serial' });

let invoiceUrl = '';
let glosaUrl = '';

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
  await expect(flash(page, 'Empenho registrado.')).toBeVisible();
  await expect(page.getByRole('heading', { name: `Empenho ${commitmentNumber}` })).toBeVisible();

  await page.getByRole('button', { name: 'Lançar movimento' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Valor/).fill('1.000,00');
  await dialog
    .getByLabel(/^Justificativa/)
    .fill('Reforço para cobrir o aumento de alunos atendidos.');
  await dialog.getByRole('button', { name: 'Lançar' }).click();
  await expect(flash(page, 'Reforço lançado.')).toBeVisible();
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
  await page.getByLabel(/^Arquivo da nota/).setInputFiles({
    name: 'nota.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  await page.getByRole('button', { name: 'Registrar nota' }).click();
  await expect(flash(page, 'Nota registrada.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toBeVisible();
  invoiceUrl = page.url().split('?')[0]!;

  await page.getByRole('button', { name: 'Iniciar conferência' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(flash(page, 'Conferência iniciada.')).toBeVisible();

  await page.getByRole('button', { name: 'Encaminhar para atesto' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(flash(page, 'Nota encaminhada para atesto')).toBeVisible();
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
  await expect(flash(page, 'Nota atestada. Está apta à liquidação.')).toBeVisible();
});

test('fiscal propõe glosa na nota', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto(invoiceUrl);
  await page.getByRole('link', { name: 'Propor glosa' }).click();
  await page.getByLabel(/^Valor da glosa/).fill('500,00');
  await page
    .getByLabel(/^Motivo/)
    .fill('Gêneros perecíveis entregues fora da especificação em duas escolas.');
  await page.getByRole('button', { name: 'Propor glosa' }).click();
  await expect(flash(page, 'Glosa proposta. Aguarda análise.')).toBeVisible();
  glosaUrl = page.url().split('?')[0]!;
});

test('gestor analisa e efetiva a glosa', async ({ page }) => {
  await signIn(page, GESTOR);
  await page.goto(glosaUrl);
  await page.getByRole('button', { name: 'Iniciar análise' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^Fundamentação/)
    .fill('Conferir as guias de entrega e o laudo da nutricionista.');
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(flash(page, 'Análise iniciada.')).toBeVisible();

  await page.getByRole('button', { name: 'Efetivar' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^Fundamentação/)
    .fill('Laudo confirma a inadequação dos itens; cláusula de qualidade descumprida.');
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  await expect(flash(page, 'Glosa efetivada.')).toBeVisible();
});

test('tesouraria liquida a nota com retenção e registra o pagamento', async ({ page }) => {
  await signIn(page, TESOURARIA);
  await page.goto(invoiceUrl);
  await page.getByRole('link', { name: 'Liquidar' }).click();
  const commitment = page.getByLabel(/^Empenho/);
  const value = await commitment
    .locator('option', { hasText: commitmentNumber })
    .first()
    .getAttribute('value');
  await commitment.selectOption(value!);
  await page.waitForLoadState('networkidle');
  // A glosa efetivada reduz o valor a liquidar.
  await expect(page.getByLabel(/^Valor liquidado/)).toHaveValue('9.500,00');
  await page.getByLabel(/^Documento de liquidação/).fill(`LQ${suffix}`);
  await page.getByRole('button', { name: 'Incluir retenção' }).click();
  await page.getByLabel('Alíquota (%) da retenção 1').fill('5');
  await page.getByLabel('Valor retido (R$) da retenção 1').fill('475,00');
  await page.getByRole('button', { name: 'Registrar liquidação' }).click();
  await expect(flash(page, 'Liquidação registrada.')).toBeVisible();

  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/^Valor pago ao fornecedor/)).toHaveValue('9.025,00');
  await dialog.getByLabel(/^Ordem bancária/).fill(`OB${suffix}`);
  await dialog.getByLabel(/^Comprovante/).setInputFiles({
    name: 'comprovante.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  await dialog.getByRole('button', { name: 'Registrar pagamento' }).click();
  await expect(flash(page, 'Pagamento registrado.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Baixar arquivo' })).toBeVisible();

  await page.goto('/financeiro/pagamentos?ver=pagos');
  await expect(page.getByRole('link', { name: `OB${suffix}` })).toBeVisible();
});

test('painel, saldos, relatórios e configurações do financeiro', async ({ page }) => {
  await signIn(page, TESOURARIA);
  await page.goto('/financeiro');
  await expect(page.getByRole('heading', { name: 'Painel financeiro' })).toBeVisible();
  await page.getByRole('link', { name: '014/2026', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Saldos do contrato 014/2026' })).toBeVisible();
  await expect(page.getByText(/R\$\s9\.500,00/).first()).toBeVisible();

  await page.goto('/financeiro/relatorios');
  await page.getByLabel('Relatório', { exact: true }).selectOption('financeiro_pagamentos');
  const xlsxHref = await page
    .getByRole('link', { name: 'Baixar planilha (XLSX)' })
    .getAttribute('href');
  const xlsx = await page.request.get(xlsxHref!);
  expect(xlsx.status()).toBe(200);
  expect(xlsx.headers()['content-type']).toContain('spreadsheetml');
  expect((await xlsx.body()).subarray(0, 2).toString()).toBe('PK');

  await page.getByRole('button', { name: 'Gerar PDF' }).click();
  await expect(flash(page, 'Relatório pedido.')).toBeVisible();
  const download = page.getByRole('link', { name: 'Baixar PDF' }).first();
  await expect(download).toBeVisible({ timeout: 90_000 });
  const pdf = await page.request.get((await download.getAttribute('href'))!);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');

  await page.goto('/financeiro/configuracoes');
  await page.getByLabel('Prazo do pagamento (dias)').fill('20');
  await page
    .getByLabel(/^Motivo da alteração/)
    .fill('Decreto municipal reduziu o prazo de pagamento.');
  await page.getByRole('button', { name: 'Salvar configurações' }).click();
  await expect(flash(page, 'Configurações salvas.')).toBeVisible();
  await expect(page.getByLabel('Prazo do pagamento (dias)')).toHaveValue('20');
});
