import { expect, test, type Page } from '@playwright/test';
import { adminMfaAvailable, signInAsAdmin } from './support/admin-mfa';

/**
 * Central de alterações (fase 07, telas da entrega 7b): cálculo do reajuste, planilhas de custo,
 * configurações (índices e modelos) e relatórios. Nada aqui é formalizado, para não mudar a
 * vigência nem os valores usados pelos outros testes.
 */
const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const CONTRATOS = 'contratos@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

const flash = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const suffix = Date.now().toString().slice(-6);

async function pickContract(page: Page, number: string) {
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract.locator('option', { hasText: number }).first().getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForLoadState('networkidle');
}

test.describe.configure({ mode: 'serial' });

test('setor de contratos simula e grava o reajuste por percentual informado', async ({ page }) => {
  await signIn(page, CONTRATOS);
  await page.goto('/contratos/alteracoes/novo');
  await pickContract(page, '001/2026');
  await page.getByLabel('Tipo de alteração *').selectOption({ label: 'Reajuste' });
  await page.getByLabel('Descrição *').fill(`Reajuste anual de teste ${suffix}`);
  await page.getByLabel('Justificativa *').fill('Anualidade completada desde a data do orçamento.');
  await page.getByRole('button', { name: 'Remover alteração 1' }).click();
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await expect(flash(page, 'Pedido registrado.')).toBeVisible();

  await page.getByRole('link', { name: 'Cálculo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Simular o reajuste' })).toBeVisible();
  await page.getByLabel('Método', { exact: true }).selectOption('manual');
  await page.getByLabel('Mês inicial *').fill('2025-01');
  await page.getByLabel('Mês final *').fill('2025-12');
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel('Efeitos a partir de *').fill(today);
  await page.getByLabel('Percentual (método manual)').fill('5,00');
  await page
    .getByLabel('Justificativa')
    .fill('Percentual acordado com base na variação do período.');
  await page.getByRole('button', { name: 'Simular' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado da simulação' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Novos preços' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Gravar este cálculo no pedido' }).click();
  await expect(flash(page, 'Cálculo gravado no pedido.')).toBeVisible();
  await expect(page.getByText(/Gravado em/)).toBeVisible();
});

test('setor de contratos monta a planilha de custos e fecha a versão original', async ({
  page,
}) => {
  await signIn(page, CONTRATOS);
  await page.goto('/contratos');
  await page.getByRole('link', { name: '001/2026' }).first().click();
  await page.getByRole('link', { name: 'Alterações', exact: true }).click();
  await page.getByRole('link', { name: 'Planilhas de custo' }).click();

  await page.getByRole('button', { name: 'Nova planilha' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Categoria profissional *').fill(`Servente ${suffix}`);
  await dialog.getByLabel('Postos *').fill('2');
  await dialog.getByRole('button', { name: 'Criar planilha' }).click();
  await expect(flash(page, 'Planilha criada.')).toBeVisible();

  const card = page.getByRole('region', { name: `Planilha Servente ${suffix}` });
  await card.getByRole('button', { name: 'Nova versão' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Criar versão' }).click();
  await expect(flash(page, 'Versão criada em rascunho.')).toBeVisible();

  await page.getByLabel('Rubrica 1', { exact: true }).fill('Salário base');
  await page.getByLabel('Valor da rubrica 1').fill('1.800,00');
  await page.getByRole('button', { name: 'Incluir rubrica' }).click();
  await page.getByLabel('Rubrica 2', { exact: true }).fill('Uniformes');
  await page.getByLabel('Tipo da rubrica 2').selectOption('insumo');
  await page.getByLabel('Valor da rubrica 2').fill('50,00');
  await expect(page.getByText('R$ 1.850,00')).toBeVisible();
  await page.getByRole('button', { name: 'Salvar rubricas' }).click();
  await expect(flash(page, 'Rubricas salvas.')).toBeVisible();

  await page.getByRole('button', { name: 'Fechar versão' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar versão' }).click();
  await expect(flash(page, 'Versão fechada.')).toBeVisible();
  await expect(page.getByText('Total mensal')).toBeVisible();
});

test('administrador cadastra índice e o setor de contratos lança o valor com a fonte', async ({
  browser,
}) => {
  test.skip(!adminMfaAvailable, 'KEYCLOAK_ADMIN_CLIENT_SECRET não configurado');
  const admin = await browser.newPage();
  await signInAsAdmin(admin);
  await admin.goto('/contratos/alteracoes/configuracoes?aba=indices');
  await admin.getByRole('button', { name: 'Novo índice' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel('Código *').fill(`e2e_${suffix}`);
  await dialog.getByLabel('Nome *').fill(`Índice de teste ${suffix}`);
  await dialog.getByLabel('Instituição responsável *').fill('Instituto de teste');
  await dialog.getByRole('button', { name: 'Criar índice' }).click();
  await expect(flash(admin, 'Índice criado.')).toBeVisible();
  const indexUrl = admin.url().split('?')[0]!;

  await admin.goto('/contratos/alteracoes/configuracoes?aba=modelos');
  await admin.getByRole('link', { name: 'Termo aditivo' }).first().click();
  await expect(admin.getByLabel('Texto do modelo (HTML) *')).toBeVisible();
  await admin.close();

  const page = await browser.newPage();
  await signIn(page, CONTRATOS);
  await page.goto(indexUrl);
  await page.getByRole('button', { name: 'Lançar valor' }).click();
  const value = page.getByRole('dialog');
  await value.getByLabel('Mês de referência *').fill('2025-11');
  await value.getByLabel('Variação no mês (%)').fill('0,42');
  await value.getByRole('button', { name: 'Salvar' }).click();
  await expect(value.getByText('Revise os campos destacados.')).toBeVisible();
  await value
    .getByLabel('Fonte consultada *')
    .fill('Tabela oficial do instituto, edição de dezembro');
  await value.getByRole('button', { name: 'Salvar' }).click();
  await expect(flash(page, 'Valor lançado.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '11/2025' })).toBeVisible();
  await page.close();
});

test('setor de contratos pede o relatório consolidado em PDF', async ({ page }) => {
  await signIn(page, CONTRATOS);
  await page.goto('/contratos/alteracoes/relatorios');
  await page.getByRole('button', { name: 'Gerar PDF' }).click();
  await expect(flash(page, 'Relatório pedido.')).toBeVisible();
  const item = page
    .getByRole('listitem')
    .filter({ hasText: 'Alterações contratuais consolidadas' })
    .first();
  await expect(item).toBeVisible();
  // O worker gera o PDF; a tela se atualiza sozinha enquanto há relatório em geração.
  await expect(item.getByRole('link', { name: 'Baixar PDF' })).toBeVisible({ timeout: 45_000 });
});
