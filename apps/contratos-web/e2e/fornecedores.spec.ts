import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const nav = (page: Page) => page.getByRole('navigation', { name: 'Navegação principal' });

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
  const base = `9903${String(Date.now()).slice(-8)}`;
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

/** PDF mínimo: o tipo é conferido pelo conteúdo (assinatura %PDF), não pela extensão. */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

test.describe.configure({ mode: 'serial' });

const name = `[FICTÍCIO] Fornecedor E2E ${Date.now().toString().slice(-6)}`;
let supplierUrl = '';

test('setor de contratos cadastra fornecedor completo, contato e certidão com arquivo', async ({
  page,
}) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  await nav(page).getByRole('link', { name: 'Fornecedores' }).click();
  await page.getByRole('link', { name: 'Novo fornecedor' }).click();
  await page.getByLabel(/^CNPJ ou CPF/).fill(fictitiousCnpj());
  await page.getByLabel(/^Razão social ou nome/).fill(name);
  await page.getByLabel('Inscrição estadual').fill('24.000.000-1');
  await page.getByLabel('Logradouro').fill('Rua Fictícia');
  await page.getByLabel('Número').fill('100');
  await page.getByLabel('CEP').fill('69301-000');
  await page.getByLabel('Município', { exact: true }).fill('Boa Vista');
  await page.getByLabel('UF').fill('RR');
  await page.getByRole('button', { name: 'Cadastrar fornecedor' }).click();
  await expect(page.getByText('Fornecedor cadastrado.')).toBeVisible();
  supplierUrl = page.url().split('?')[0]!;
  await expect(page.getByText('24.000.000-1').first()).toBeVisible();

  // contato
  await page.getByRole('button', { name: 'Incluir contato' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Tipo').selectOption('representante_legal');
  await dialog.getByLabel(/^Nome/).fill('Representante Fictício');
  await dialog.getByLabel('E-mail').fill('representante@fornecedor.exemplo.invalid');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Contato incluído.')).toBeVisible();
  await expect(page.getByText('Representante Fictício')).toBeVisible();

  // certidão vencida, com PDF
  await page.getByRole('button', { name: 'Incluir documento' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Tipo').selectOption('cndt');
  await dialog.getByLabel('Número').fill('CNDT-E2E-1');
  await dialog.getByLabel('Validade').fill('2026-01-31');
  await dialog.getByLabel('Arquivo').setInputFiles({
    name: 'cndt.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Documento incluído.')).toBeVisible();
  const row = page.getByRole('row', { name: /CNDT/ });
  await expect(row.getByText('Vencida', { exact: true })).toBeVisible();
  await expect(page.getByText(/certidão\(ões\) vencida/)).toBeVisible();

  // o download devolve o mesmo arquivo
  const href = await row.getByRole('link', { name: 'cndt.pdf' }).getAttribute('href');
  const file = await page.request.get(href!);
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toContain('application/pdf');
  expect(Buffer.compare(await file.body(), PDF)).toBe(0);

  // arquivo que não é PDF nem imagem é recusado
  await page.getByRole('button', { name: 'Incluir documento' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Tipo').selectOption('outro');
  await dialog.getByLabel('Arquivo').setInputFiles({
    name: 'planilha.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('isto não é um PDF'),
  });
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(dialog.getByText(/formato não aceito/)).toBeVisible();
  await page.keyboard.press('Escape');

  // sem permissão bancária: não inclui conta
  await expect(page.getByRole('button', { name: 'Incluir conta', exact: true })).toHaveCount(0);

  // filtro de certidões vencidas na lista
  await page.goto('/fornecedores?certidoes=vencidas');
  await expect(page.getByRole('link', { name })).toBeVisible();
});

test('setor financeiro cadastra conta; números completos só sob demanda e auditados', async ({
  page,
}) => {
  await signIn(page, 'financeiro@norte.exemplo.invalid');
  await page.goto(supplierUrl);
  await page.getByRole('button', { name: 'Incluir conta', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Código do banco/).fill('001');
  await dialog.getByLabel('Banco', { exact: true }).fill('Banco Fictício');
  await dialog.getByLabel(/^Agência/).fill('1234-5');
  await dialog.getByLabel(/^Conta com dígito/).fill('987654-3');
  await dialog.getByLabel(/^Motivo/).fill('Cadastro inicial informado pelo fornecedor.');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Dados bancários incluídos.')).toBeVisible();

  const contas = page.locator('#contas');
  await expect(contas.getByText(/Conta \S*543/)).toBeVisible();
  await expect(contas.getByText('987654-3')).toHaveCount(0);

  await contas.getByRole('link', { name: 'Mostrar números' }).click();
  await expect(contas.getByText(/987654-3/)).toBeVisible();
  await expect(page.getByText('Consultou dados bancários completos')).toBeVisible();
});
