import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const OUTRO_FISCAL = 'fiscal.adm@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

const suffix = Date.now().toString().slice(-6);
const freeItem = `Entrega extra E2E ${suffix}`;

test.describe.configure({ mode: 'serial' });

let measurementUrl = '';

test('fiscal elabora a medição, corrige e registra', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/medicoes');
  await page.getByRole('link', { name: 'Nova medição' }).click();
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract
    .locator('option', { hasText: '014/2026' })
    .first()
    .getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  // O editor de itens só guarda o que foi digitado depois de hidratado.
  await page.waitForLoadState('networkidle');

  // Aceito mais recusado acima do informado é recusado pela validação.
  await page.getByLabel('Informada do item 1').fill('10');
  await page.getByLabel('Aceita do item 1').fill('9');
  await page.getByLabel('Recusada do item 1').fill('2');
  await page.getByRole('button', { name: 'Salvar medição' }).click();
  await expect(page.getByText('Revise os campos destacados.')).toBeVisible();

  await page.getByLabel('Aceita do item 1').fill('8,5');
  await page.getByLabel('Recusada do item 1').fill('1,5');
  await page.getByRole('button', { name: 'Incluir item fora do contrato' }).click();
  const n = await page.getByLabel(/^Informada do item/).count();
  await page.getByLabel(`Descrição do item ${n}`).fill(freeItem);
  await page.getByLabel(`Unidade do item ${n}`).fill('un');
  await page.getByLabel(`Informada do item ${n}`).fill('3');
  await page.getByLabel(`Aceita do item ${n}`).fill('3');
  await page.getByRole('button', { name: 'Salvar medição' }).click();
  await expect(page.getByText('Medição salva em elaboração.', { exact: false })).toBeVisible();
  measurementUrl = page.url().split('?')[0]!;
  await expect(page.getByText(freeItem)).toBeVisible();

  await page.getByRole('link', { name: 'Editar' }).click();
  await page.getByLabel('Observações', { exact: true }).fill('Entregas conferidas nas escolas.');
  await page.getByRole('button', { name: 'Salvar alterações' }).click();
  await expect(page.getByText('Alterações salvas.')).toBeVisible();
  await expect(page.getByText('Entregas conferidas nas escolas.')).toBeVisible();

  await page.getByRole('button', { name: 'Registrar' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^Manifestação técnica/)
    .fill('Quantidades conferidas no local; parte recusada por avaria.');
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Medição registrada. Aguarda o ateste do gestor.')).toBeVisible();
  // Quem registra não atesta, e a medição registrada não se edita.
  await expect(page.getByRole('button', { name: 'Atestar ou devolver' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Editar' })).toHaveCount(0);
});

test('gestor atesta a medição', async ({ page }) => {
  await signIn(page, GESTOR);
  await page.goto(measurementUrl);
  await page.getByRole('button', { name: 'Atestar ou devolver' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Manifestação do gestor/).fill('Atesto as quantidades aceitas.');
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Medição atestada.')).toBeVisible();
  await expect(page.getByText('Atestada', { exact: true }).first()).toBeVisible();
});

test('fiscal de outro contrato não vê a medição', async ({ page }) => {
  await signIn(page, OUTRO_FISCAL);
  await page.goto(measurementUrl);
  await expect(page.getByText('Não foi possível carregar esta tela.')).toBeVisible();
});
