import { expect, test, type Page } from '@playwright/test';

/**
 * Central de alterações (fase 07): o gestor pede, o setor de contratos instrui, a autoridade
 * decide e o setor de contratos prepara, assina, formaliza e publica o termo aditivo. A alteração
 * é de cláusula, para não mexer na vigência nem nos valores usados pelos outros testes.
 */
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');
const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';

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

/** Abre o diálogo do botão, preenche o despacho e confirma. */
async function step(
  page: Page,
  button: string,
  fill: (d: ReturnType<Page['getByRole']>) => Promise<void>,
) {
  await page.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await fill(dialog);
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialog).toBeHidden();
}

test.describe.configure({ mode: 'serial' });

let changeUrl = '';

test('gestor registra o pedido com a alteração de cláusula', async ({ page }) => {
  await signIn(page, GESTOR);
  await page.goto('/contratos/alteracoes');
  await expect(page.getByRole('heading', { name: 'Alterações contratuais' })).toBeVisible();
  await page.getByRole('link', { name: 'Novo pedido' }).click();
  const contract = page.getByLabel('Contrato', { exact: true });
  const value = await contract
    .locator('option', { hasText: '014/2026' })
    .first()
    .getAttribute('value');
  await contract.selectOption(value!);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForLoadState('networkidle');

  // Sem tipo e sem justificativa, a API recusa e o formulário mantém o que foi digitado.
  await page.getByLabel('Descrição *').fill(`Ajuste da cláusula de entrega ${suffix}`);
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await expect(page.getByText('Revise os campos destacados.')).toBeVisible();

  await page.getByLabel('Tipo de alteração *').selectOption({ label: 'Alteração de cláusulas' });
  await page
    .getByLabel('Justificativa *')
    .fill('A unidade precisa receber os gêneros em dois turnos.');
  await page.getByLabel('Natureza *').selectOption('clausula');
  await page.getByLabel('Cláusula').fill('cláusula 6.1');
  await page.getByLabel('Nova redação *').fill('A entrega ocorre em dois turnos, manhã e tarde.');
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await expect(flash(page, 'Pedido registrado.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Pedido de alteração \d+\/\d{4}/ })).toBeVisible();
  await expect(page.getByText('Alteração de cláusula (cláusula 6.1)')).toBeVisible();
  changeUrl = page.url().split('?')[0]!;
});

test('setor de contratos instrui e a autoridade defere', async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page, CONTRATOS);
  await page.goto(changeUrl);
  for (const [stepLabel, opinion] of [
    ['Análise documental', 'Análise documental'],
    ['Análise do gestor', 'Manifestação do gestor'],
    ['Análise financeira e orçamentária', 'Manifestação financeira e orçamentária'],
  ] as const) {
    await step(page, 'Encaminhar para etapa', async (d) => {
      await d.getByLabel('Encaminhar para *').selectOption({ label: stepLabel });
      await d.getByLabel('Despacho de encaminhamento *').fill('Encaminho para análise da etapa.');
    });
    await expect(flash(page, 'Pedido encaminhado.')).toBeVisible();
    await step(page, 'Registrar manifestação', async (d) => {
      await d.getByLabel('Tipo de manifestação *').selectOption({ label: opinion });
      await d.getByLabel('Texto da manifestação *').fill('De acordo com a alteração pedida.');
    });
    await expect(flash(page, 'Manifestação registrada.')).toBeVisible();
  }
  await step(page, 'Enviar para decisão', async (d) => {
    await d.getByLabel('Despacho *').fill('Instrução concluída, à autoridade.');
  });
  await expect(flash(page, 'Pedido enviado para decisão.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Decidir', exact: true })).toHaveCount(0);
  await page.close();

  const boss = await browser.newPage();
  await signIn(boss, PREFEITO);
  await boss.goto(changeUrl);
  await step(boss, 'Decidir', async (d) => {
    await d.getByLabel('Decisão *', { exact: true }).selectOption('deferido');
    await d.getByLabel('Fundamentação da decisão *').fill('Defiro, conforme a instrução.');
  });
  await expect(flash(boss, 'Decisão registrada.')).toBeVisible();
  await expect(boss.getByText('Deferida', { exact: true }).first()).toBeVisible();
  await boss.close();
});

test('setor de contratos prepara, assina, formaliza e publica o termo aditivo', async ({
  page,
}) => {
  await signIn(page, CONTRATOS);
  await page.goto(changeUrl);
  await page.getByRole('link', { name: 'aba Alterações do contrato' }).click();
  await expect(page.getByRole('heading', { name: 'Histórico da vigência' })).toBeVisible();

  await page.getByRole('button', { name: 'Preparar instrumento' }).click();
  const create = page.getByRole('dialog');
  await create.getByLabel('Objeto do instrumento').fill('Altera a cláusula de entrega.');
  await create.getByRole('button', { name: 'Criar instrumento' }).click();
  await expect(flash(page, 'Instrumento criado.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Simulação dos efeitos' })).toBeVisible();

  // Sem assinatura, a formalização é recusada.
  await page.getByRole('button', { name: 'Formalizar', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Formalizar' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Registrar assinatura' }).click();
  dialog = page.getByRole('dialog');
  const today = new Date().toISOString().slice(0, 10);
  await dialog.getByLabel('Data da assinatura *').fill(today);
  await dialog
    .getByLabel('Arquivo assinado')
    .setInputFiles({ name: 'termo.pdf', mimeType: 'application/pdf', buffer: PDF });
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(flash(page, 'Assinatura registrada.')).toBeVisible();

  await page.getByRole('button', { name: 'Formalizar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Formalizar' }).click();
  await expect(flash(page, 'Instrumento formalizado.')).toBeVisible();
  await expect(page.getByText('Aguardando publicação')).toBeVisible();

  await page.getByRole('button', { name: 'Registrar publicação' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Data da publicação *').fill(today);
  await dialog.getByLabel('Onde foi publicado *').fill(`PNCP, controle ${suffix}`);
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(flash(page, 'Publicação registrada.')).toBeVisible();

  // A minuta do termo mostra a prévia preenchida.
  await page.getByRole('link', { name: 'Minuta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minuta: Termo aditivo' })).toBeVisible();
  await expect(page.getByTitle('Prévia da minuta')).toBeVisible();
});
