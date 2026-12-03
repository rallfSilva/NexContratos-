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

/** CNPJ válido e fictício (faixa 99), diferente a cada execução. */
function fictitiousCnpj(): string {
  const base = `9902${String(Date.now()).slice(-8)}`;
  const dv = (digits: string) => {
    const weights =
      digits.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = digits.split('').reduce((t, d, i) => t + Number(d) * weights[i]!, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base);
  return `${base}${d1}${dv(`${base}${d1}`)}`;
}

/** Escolhe a opção cujo texto contém o trecho (o rótulo completo varia com os dados). */
async function selectByText(page: Page, label: string | RegExp, text: string) {
  const select = page.getByLabel(label);
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Navegação principal' });

test.describe.configure({ mode: 'serial' });

let contractUrl = '';
const number = `E2E-${Date.now().toString().slice(-6)}`;

test('área de contratos cadastra fornecedor e registra o rascunho do contrato', async ({
  page,
}) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  await nav(page).getByRole('link', { name: 'Fornecedores' }).click();
  await expect(page.getByRole('heading', { name: 'Fornecedores', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Fornecedores do órgão' })).toContainText(
    'Limpa Bem',
  );

  await page.getByRole('link', { name: 'Novo fornecedor' }).click();
  await page.getByLabel('CNPJ ou CPF').fill('11.111.111/1111-11');
  await page.getByLabel('Razão social ou nome').fill('[FICTÍCIO] Fornecedor de Teste E2E');
  await page.getByRole('button', { name: 'Cadastrar fornecedor' }).click();
  await expect(page.getByText('CNPJ inválido')).toBeVisible();
  // o que foi digitado continua no formulário
  await expect(page.getByLabel('Razão social ou nome')).toHaveValue(
    '[FICTÍCIO] Fornecedor de Teste E2E',
  );
  await page.getByLabel('CNPJ ou CPF').fill(fictitiousCnpj());
  await page.getByRole('button', { name: 'Cadastrar fornecedor' }).click();
  await expect(page.getByText('Fornecedor cadastrado.')).toBeVisible();

  await nav(page).getByRole('link', { name: 'Contratos' }).click();
  await page.getByRole('link', { name: 'Novo contrato' }).click();
  const next = () => page.getByRole('button', { name: 'Próxima etapa' }).click();

  // Etapa 1: identificação
  await expect(page.getByRole('heading', { name: 'Etapa 1 de 6: Identificação' })).toBeVisible();
  await page.getByLabel('Número do contrato').fill(number);
  await page.getByLabel(/^Objeto/).fill('[FICTÍCIO] Fornecimento de material de expediente');
  await page.getByLabel('Categoria').selectOption({ label: 'Fornecimento de bens' });
  await page.getByLabel('Fornecimento parcelado').check();
  await next();
  // Etapa 2: origem (licitação exige modalidade; pregão vem marcado)
  await expect(page.getByLabel('Modalidade')).toHaveValue('pregao');
  await page.getByLabel('Fundamento legal').fill('Lei nº 14.133/2021');
  await next();
  // Etapa 3: partes
  await selectByText(page, /^Fornecedor/, 'Fornecedor de Teste E2E');
  await next();
  // Etapa 4: valores e vigência; o fim fica vazio de propósito
  await page.getByLabel('Valor global (R$)').fill('12.500,00');
  await page.getByLabel('Início da vigência').fill('2026-12-10');
  await expect(page.getByLabel('Possibilidade de prorrogação')).toHaveValue('a_avaliar');
  await next();
  // Etapa 5: itens
  await page.getByRole('button', { name: 'Adicionar item' }).click();
  await page.getByLabel('Item 1: descrição').fill('Resma de papel A4');
  await page.getByLabel('Item 1: unidade').fill('resma');
  await page.getByLabel('Item 1: quantidade').fill('500');
  await page.getByLabel('Item 1: preço unitário').fill('25');
  await expect(page.getByText('R$ 12.500,00')).toBeVisible();
  await next();
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();

  // O servidor recusa e a tela volta para a etapa com o erro, sem perder o que foi digitado.
  await expect(
    page.getByRole('heading', { name: 'Etapa 4 de 6: Valores e vigência' }),
  ).toBeVisible();
  await expect(page.getByLabel('Valor global (R$)')).toHaveValue('12.500,00');
  await page.getByLabel('Fim da vigência').fill('2027-12-09');
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();

  await expect(page.getByRole('heading', { name: `Contrato ${number}` })).toBeVisible();
  await expect(page.getByText('Rascunho registrado')).toBeVisible();
  contractUrl = page.url().split('?')[0]!;
  // quem registrou não vê o botão de aprovar
  await expect(page.getByRole('button', { name: 'Aprovar' })).toHaveCount(0);

  const tabs = page.getByRole('navigation', { name: 'Seções do contrato' });
  for (const t of [
    'Resumo',
    'Dados gerais',
    'Fornecedor',
    'Valores',
    'Vigência',
    'Itens',
    'Responsáveis',
    'Documentos',
    'Linha do tempo',
  ]) {
    await expect(tabs.getByRole('link', { name: t, exact: true })).toBeVisible();
  }
  await tabs.getByRole('link', { name: 'Dados gerais' }).click();
  await expect(page.getByText('Fornecimento parcelado')).toBeVisible();
  await expect(page.getByText('Lei nº 14.133/2021')).toHaveCount(2); // regime e fundamento
  await tabs.getByRole('link', { name: 'Itens' }).click();
  await expect(page.getByRole('table', { name: 'Itens do contrato' })).toContainText(
    'Resma de papel A4',
  );

  await tabs.getByRole('link', { name: 'Documentos' }).click();
  await page.getByRole('button', { name: 'Anexar documento' }).click();
  await page.getByLabel('Título').fill('Minuta do contrato');
  await page.getByLabel('Arquivo').setInputFiles({
    name: 'minuta.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n'),
  });
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Documento anexado.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Documentos do contrato' })).toContainText(
    'Minuta do contrato',
  );

  await tabs.getByRole('link', { name: 'Responsáveis' }).click();
  await selectByText(page, 'Servidor', 'Sara Fiscal Setorial');
  await page.getByLabel('Função').selectOption('sector_inspector');
  await page.getByLabel('Motivo').fill('Acompanhar as entregas nas unidades de saúde');
  await page.getByRole('button', { name: 'Designar' }).click();
  await expect(page.getByText('Designação registrada')).toBeVisible();
  await expect(page.getByTestId('designations')).toContainText('Sara Fiscal Setorial');

  await tabs.getByRole('link', { name: 'Linha do tempo' }).click();
  const timeline = page.getByTestId('timeline');
  await expect(timeline).toContainText('Inclusão de documento');
  await expect(timeline).toContainText('Designação');
  await expect(timeline).toContainText('Cadastro');
});

test('listagem filtra, ordena e exporta', async ({ page }) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  await page.goto('/contratos');
  await page.getByText('Mais filtros').click();
  await page.getByLabel('Categoria').selectOption({ label: 'Fornecimento de bens' });
  await page.getByRole('button', { name: 'Filtrar' }).click();
  const table = page.getByRole('table', { name: 'Contratos do órgão' });
  await expect(table).toContainText(number);
  await expect(table).not.toContainText('001/2026');
  await table.getByRole('link', { name: /Valor vigente/ }).click();
  await expect(page).toHaveURL(/ordem=valor/);
  await expect(page).toHaveURL(/categoria=/);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Exportar CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});

test('autoridade competente aprova o contrato', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  await page.goto(contractUrl);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByRole('button', { name: 'Aprovar contrato' }).click();
  await expect(page.getByText('Contrato aprovado e vigente.')).toBeVisible();
  await expect(page.getByTestId('contract-status')).toHaveText('Vigente');
  // aprovado: sem edição para a autoridade (ela não tem contracts:contract:update)
  await expect(page.getByRole('link', { name: 'Editar' })).toHaveCount(0);
});

test('fiscal vê só os contratos em que está designado', async ({ page }) => {
  await signIn(page, 'fiscal.tecnico@norte.exemplo.invalid');
  await nav(page).getByRole('link', { name: 'Contratos' }).click();
  await expect(page.getByText('Você vê só os contratos em que está designado')).toBeVisible();
  const table = page.getByRole('table', { name: 'Contratos do órgão' });
  await expect(table).toContainText('014/2026');
  await expect(table).not.toContainText('001/2026');
  await expect(nav(page).getByRole('link', { name: 'Fornecedores' })).toBeVisible();
});
