import { expect, test, type Locator, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

/** Escolhe a opção cujo texto contém o trecho (o rótulo completo varia com os dados). */
async function selectByText(scope: Page | Locator, label: string | RegExp, text: string) {
  const select = scope.getByLabel(label);
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

/** Confirmação depois de salvar. */
const flash = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date(Date.now() - 4 * 3600_000);
const nextYear = new Date(today);
nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
nextYear.setUTCDate(nextYear.getUTCDate() - 1);

const suffix = Date.now().toString().slice(-6);
const agencyName = `[FICTÍCIO] Secretaria Estadual de Compras ${suffix}`;
const ataNumber = `EST-${suffix}`;
const contractNumber = `ADS-${suffix}`;
const commitmentNumber = `2026NE9${suffix}`;

test.describe.configure({ mode: 'serial' });

let ataUrl = '';
let requestUrl = '';
let contractUrl = '';

test('setor de contratos cadastra a ata de outro órgão e pede a adesão', async ({ page }) => {
  await signIn(page, CONTRATOS);

  // órgão gerenciador externo
  await page.goto('/atas/configuracoes');
  await page.getByRole('button', { name: 'Cadastrar órgão externo' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Nome do órgão/).fill(agencyName);
  await dialog.getByLabel(/^CNPJ/).fill(`93${Date.now().toString().slice(-12)}`);
  await dialog.getByLabel(/^Esfera/).selectOption('estadual');
  await dialog.getByLabel(/^UF/).fill('RR');
  await dialog.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(flash(page, 'Órgão externo cadastrado.')).toBeVisible();
  await expect(page.getByTestId('external-agencies')).toContainText(agencyName);

  // ata do estado à qual o município adere
  await page.goto('/atas/novo');
  const next = () => page.getByRole('button', { name: 'Próxima etapa' }).click();
  await page.getByLabel(/^Papel do órgão/).selectOption('aderente');
  await page.getByLabel(/^Número da ata/).fill(ataNumber);
  await page
    .getByLabel(/^Objeto/)
    .fill('[FICTÍCIO] Registro de preços estadual de material de limpeza');
  await next();
  await selectByText(page, /^Órgão gerenciador/, agencyName);
  await next();
  await next();
  await page.getByLabel('Início da vigência').fill(iso(today));
  await page.getByLabel('Fim da vigência').fill(iso(nextYear));
  await next();
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();
  await expect(page.getByRole('heading', { name: `Ata ${ataNumber}` })).toBeVisible();
  ataUrl = page.url().split('?')[0]!;

  const sections = page.getByRole('navigation', { name: 'Seções da ata' });
  await sections.getByRole('link', { name: 'Fornecedores' }).click();
  await page.getByRole('button', { name: 'Incluir fornecedor' }).click();
  dialog = page.getByRole('dialog');
  await selectByText(dialog, /^Fornecedor/, 'Limpa Bem');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Fornecedor incluído na ata.')).toBeVisible();

  await sections.getByRole('link', { name: 'Itens e saldos' }).click();
  await page.getByRole('button', { name: 'Incluir item' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Descrição/).fill('Detergente neutro 5 L');
  await dialog.getByLabel(/^Unidade/).fill('galão');
  await dialog.getByLabel(/^Quantidade registrada/).fill('1000');
  await dialog.getByLabel(/^Preço unitário/).fill('20');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Item incluído.')).toBeVisible();

  await page.getByRole('button', { name: 'Pôr em vigor' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Motivo/).fill('Cópia da ata estadual conferida com o PNCP.');
  await dialog.getByRole('button', { name: 'Pôr em vigor' }).click();
  await expect(page.getByText('A ata entrou em vigor.')).toBeVisible();

  // pedido de adesão (adesão solicitada ao estado)
  await sections.getByRole('link', { name: 'Pedidos' }).click();
  await page.getByRole('link', { name: 'Pedir adesão' }).click();
  await page.getByLabel(/^Descrição/).fill('Adesão para abastecer as escolas municipais');
  await page
    .getByLabel(/^Justificativa/)
    .fill('Estoque de material de limpeza esgotado nas escolas');
  await page
    .getByLabel(/^Vantagem da adesão/)
    .fill('A adesão evita nova licitação e aproveita o preço já disputado pelo estado');
  await page
    .getByLabel(/^Compatibilidade com o mercado/)
    .fill('Pesquisa de preços em três fontes confirma o preço registrado na ata');
  await page.getByLabel('Item 1: quantidade pedida').fill('40');
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await expect(flash(page, 'Pedido registrado.')).toBeVisible();
  requestUrl = page.url().split('?')[0]!;

  // instrução: anuência do gerenciador, aceite do fornecedor e envio à decisão
  for (const [party, text] of [
    ['gerenciador', 'O estado concordou com a adesão por ofício.'],
    ['fornecedor', 'O fornecedor aceitou fornecer ao município.'],
  ] as const) {
    await page.getByRole('button', { name: 'Registrar aceite' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Quem aceita/).selectOption(party);
    await dialog.getByLabel(/^Despacho/).fill(text);
    await dialog.getByRole('button', { name: 'Registrar aceite' }).click();
    await expect(flash(page, 'Registrar aceite: registrado.')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Enviar para decisão' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Despacho/).fill('Instrução concluída; à autoridade competente.');
  await dialog.getByRole('button', { name: 'Enviar para decisão' }).click();
  await expect(page.getByText('Aguardando decisão', { exact: true }).first()).toBeVisible();
});

test('autoridade autoriza a adesão', async ({ page }) => {
  await signIn(page, PREFEITO);
  await page.goto(requestUrl);
  await page.getByRole('button', { name: 'Decidir' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Decisão/).selectOption('autorizado');
  await dialog
    .getByLabel(/^Fundamentação da decisão/)
    .fill('Autorizo a adesão: vantagem e preço demonstrados nos autos.');
  await dialog.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(flash(page, 'Decisão registrada.')).toBeVisible();
  await expect(page.getByText('Autorizada', { exact: true }).first()).toBeVisible();
});

test('contrato decorrente da adesão: cadastro, vínculo com a ata e aprovação', async ({ page }) => {
  await signIn(page, CONTRATOS);
  await page.goto('/contratos/novo');
  const next = () => page.getByRole('button', { name: 'Próxima etapa' }).click();
  await page.getByLabel('Número do contrato').fill(contractNumber);
  await page.getByLabel(/^Objeto/).fill('[FICTÍCIO] Fornecimento de detergente por adesão à ata');
  await page.getByLabel('Categoria').selectOption({ label: 'Fornecimento de bens' });
  await next();
  await page.getByLabel('Fundamento legal').fill('Lei nº 14.133/2021, art. 86');
  await next();
  await selectByText(page, /^Fornecedor/, 'Limpa Bem');
  await next();
  await page.getByLabel('Valor global (R$)').fill('800,00');
  await page.getByLabel('Início da vigência').fill(iso(today));
  await page.getByLabel('Fim da vigência').fill(iso(nextYear));
  await next();
  await page.getByRole('button', { name: 'Adicionar item' }).click();
  await page.getByLabel('Item 1: descrição').fill('Detergente neutro 5 L');
  await page.getByLabel('Item 1: unidade').fill('galão');
  await page.getByLabel('Item 1: quantidade').fill('40');
  await page.getByLabel('Item 1: preço unitário').fill('20');
  await next();
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();
  await expect(page.getByRole('heading', { name: `Contrato ${contractNumber}` })).toBeVisible();
  contractUrl = page.url().split('?')[0]!;

  await page.getByRole('link', { name: 'Ata de registro de preços' }).click();
  await selectByText(page, /^Ata$/, ataNumber);
  await page.getByRole('button', { name: 'Escolher ata' }).click();
  await expect(page.getByLabel(/^Adesão autorizada/)).not.toHaveValue('');
  await selectByText(page, /^Item do contrato 1\./, 'Detergente neutro');
  await page.getByRole('button', { name: `Ligar à ata ${ataNumber}` }).click();
  await expect(flash(page, 'Contrato ligado à ata.')).toBeVisible();
  await expect(page.getByTestId('contract-ata-link')).toContainText(ataNumber);
  await expect(page.getByTestId('contract-ata-link')).toContainText('1 item(ns) ligado(s)');
});

test('autoridade aprova o contrato e o saldo da adesão é consumido', async ({ page }) => {
  await signIn(page, PREFEITO);
  await page.goto(contractUrl);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByRole('button', { name: 'Aprovar contrato' }).click();
  await expect(page.getByText('Contrato aprovado e vigente.')).toBeVisible();
});

test('financeiro empenha o contrato decorrente', async ({ page }) => {
  await signIn(page, FINANCEIRO);
  await page.goto('/financeiro/empenhos');
  await page.getByRole('link', { name: 'Novo empenho' }).click();
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract
    .locator('option', { hasText: contractNumber })
    .first()
    .getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Número do empenho *').fill(commitmentNumber);
  await page.getByLabel('Valor inicial (R$) *').fill('800,00');
  await page.getByLabel('Natureza da despesa').fill('3.3.90.30');
  await page.getByRole('button', { name: 'Registrar empenho' }).click();
  await expect(flash(page, 'Empenho registrado.')).toBeVisible();
});

test('a ata mostra o contrato decorrente empenhado e a adesão contratada', async ({ page }) => {
  await signIn(page, CONTRATOS);
  await page.goto(`${ataUrl}?aba=contratacoes`);
  const table = page.getByTestId('derived-contracts');
  await expect(table).toContainText(contractNumber);
  await expect(table).toContainText(/R\$\s800,00/);
  await page.goto(`${ataUrl}?aba=itens`);
  await expect(page.getByTestId('quantity-entries')).toContainText('Contratação');
  await page.goto(requestUrl);
  await expect(page.getByText('Contratada', { exact: true }).first()).toBeVisible();
});
