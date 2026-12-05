import { expect, test, type Locator, type Page } from '@playwright/test';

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

/** Escolhe a opção cujo texto contém o trecho (o rótulo completo varia com os dados). */
async function selectByText(scope: Locator, label: string | RegExp, text: string) {
  const select = scope.getByLabel(label);
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

test.describe.configure({ mode: 'serial' });

const number = `E2E-${Date.now().toString().slice(-6)}`;

test('setor de contratos cadastra a ata em etapas, põe em vigor e confere o saldo', async ({
  page,
}) => {
  await signIn(page, 'contratos@norte.exemplo.invalid');
  await nav(page).getByRole('link', { name: 'Atas de registro de preços' }).click();
  await expect(
    page.getByRole('heading', { name: 'Atas de registro de preços', level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId('atas-stats')).toBeVisible();

  // cadastro em etapas; as datas ficam vazias de propósito na primeira tentativa
  await page.getByRole('link', { name: 'Nova ata' }).click();
  const next = () => page.getByRole('button', { name: 'Próxima etapa' }).click();
  await expect(page.getByRole('heading', { name: 'Etapa 1 de 5: Identificação' })).toBeVisible();
  await expect(page.getByLabel(/^Papel do órgão/)).toHaveValue('gerenciador');
  await page.getByLabel(/^Número da ata/).fill(number);
  await page.getByLabel(/^Objeto/).fill('[FICTÍCIO] Registro de preços de material de expediente');
  await next();
  await expect(page.getByRole('heading', { name: 'Etapa 2 de 5: Órgãos' })).toBeVisible();
  await next();
  await expect(page.getByLabel('Modalidade')).toHaveValue('pregao');
  await page.getByLabel('Número da licitação ou contratação').fill('PE-90/2026');
  await next();
  await next();
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();
  await expect(
    page.getByRole('heading', { name: 'Etapa 4 de 5: Vigência e publicação' }),
  ).toBeVisible();
  const today = new Date();
  const end = new Date(today);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  end.setUTCDate(end.getUTCDate() - 1);
  await page.getByLabel('Início da vigência').fill(iso(today));
  await page.getByLabel('Fim da vigência').fill(iso(end));
  await page.getByRole('button', { name: 'Registrar rascunho' }).click();

  await expect(page.getByRole('heading', { name: `Ata ${number}` })).toBeVisible();
  await expect(page.getByText('Rascunho da ata registrado')).toBeVisible();
  await expect(page.getByTestId('activation-issues')).toContainText('Cadastre ao menos um item.');

  // fornecedor titular
  const sections = page.getByRole('navigation', { name: 'Seções da ata' });
  await sections.getByRole('link', { name: 'Fornecedores' }).click();
  await page.getByRole('button', { name: 'Incluir fornecedor' }).click();
  let dialog = page.getByRole('dialog');
  await selectByText(dialog, /^Fornecedor/, 'Limpa Bem');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Fornecedor incluído na ata.')).toBeVisible();
  await expect(page.getByTestId('registration-suppliers')).toContainText('Limpa Bem');

  // item
  await sections.getByRole('link', { name: 'Itens e saldos' }).click();
  await page.getByRole('button', { name: 'Incluir item' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Descrição/).fill('Resma de papel A4, 75 g/m²');
  await dialog.getByLabel(/^Unidade/).fill('resma');
  await dialog.getByLabel(/^Quantidade registrada/).fill('100');
  await dialog.getByLabel(/^Preço unitário/).fill('24,90');
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  await expect(page.getByText('Item incluído.')).toBeVisible();
  await expect(page.getByText('Tudo pronto: a ata já pode entrar em vigor.')).toBeVisible();

  // entrada em vigor
  await page.getByRole('button', { name: 'Pôr em vigor' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Motivo/).fill('Ata assinada e publicada no PNCP.');
  await dialog.getByRole('button', { name: 'Pôr em vigor' }).click();
  await expect(page.getByText('A ata entrou em vigor.')).toBeVisible();
  await expect(page.getByTestId('draft-steps')).toHaveCount(0);

  // saldo: tudo disponível para o gerenciador, com o lançamento de registro no livro
  await sections.getByRole('link', { name: 'Itens e saldos' }).click();
  await expect(page.getByTestId('item-available').first()).toHaveText('100');
  await expect(page.getByTestId('party-balances')).toContainText('100');
  await expect(page.getByTestId('quantity-entries')).toContainText('Registro');

  // a ata aparece na lista como vigente
  await page.goto(`/atas?busca=${number}`);
  await expect(page.getByTestId('atas-list')).toContainText(number);
  await expect(page.getByTestId('atas-list')).toContainText('Vigente');
});

test('autoridade consulta a ata sem botões de cadastro', async ({ page }) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');
  await page.goto(`/atas?busca=${number}`);
  await expect(page.getByRole('link', { name: 'Nova ata' })).toHaveCount(0);
  await page.getByRole('link', { name: `Ata ${number}` }).click();
  await expect(page.getByRole('heading', { name: `Ata ${number}` })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Editar dados' })).toHaveCount(0);
});
