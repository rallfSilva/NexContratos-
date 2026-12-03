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

async function selectByText(page: Page, label: string | RegExp, text: string) {
  const select =
    typeof label === 'string' ? page.getByLabel(label, { exact: true }) : page.getByLabel(label);
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

const suffix = Date.now().toString().slice(-6);
const description = `Entrega de merenda fora do horário E2E ${suffix}`;
const subject = `Esclarecimento sobre atraso E2E ${suffix}`;

test.describe.configure({ mode: 'serial' });

let occurrenceUrl = '';
let communicationUrl = '';

test('fiscal registra ocorrência, atualiza o andamento e abre providência', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/ocorrencias');
  await page.getByRole('link', { name: 'Registrar ocorrência' }).click();
  await selectByText(page, 'Contrato', '014/2026');
  await page.getByRole('button', { name: 'Continuar' }).click();

  await page.getByRole('button', { name: 'Registrar ocorrência' }).click();
  await expect(page.getByText(/descreva|informe a descrição/i).first()).toBeVisible();

  await page.getByLabel(/^Descrição/).fill(description);
  await selectByText(page, /^Gravidade/, 'Alta');
  await page.getByLabel('Local', { exact: true }).fill('Escola Municipal Centro');
  await page.getByRole('button', { name: 'Registrar ocorrência' }).click();
  await expect(page.getByText('Ocorrência registrada.')).toBeVisible();
  occurrenceUrl = page.url().split('?')[0]!;

  await page.getByRole('button', { name: 'Atualizar andamento' }).click();
  const statusDialog = page.getByRole('dialog');
  await statusDialog.getByLabel(/^Nova situação/).selectOption({ index: 1 });
  await statusDialog.getByLabel('Observação').fill('Contratada notificada por telefone.');
  await statusDialog.getByRole('button', { name: 'Atualizar' }).click();
  await expect(page.getByText('Andamento atualizado.')).toBeVisible();
  await expect(page.getByText('Contratada notificada por telefone.').first()).toBeVisible();

  await page.getByRole('button', { name: 'Nova providência' }).click();
  const actionDialog = page.getByRole('dialog');
  await actionDialog.getByLabel(/^Descrição/).fill('Regularizar o horário das entregas');
  await actionDialog
    .getByLabel(/^O que deve ser feito/)
    .fill('Entregar até as 7h em todas as escolas.');
  await actionDialog.getByLabel('Ou nome do responsável externo').fill('Preposto da contratada');
  const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await actionDialog.getByLabel(/^Prazo/).fill(due);
  await actionDialog.getByRole('button', { name: 'Criar' }).click();
  await expect(page.getByText('Providência criada.')).toBeVisible();

  await page.getByRole('button', { name: 'Iniciar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Iniciar' }).click();
  await expect(page.getByText('Providência em andamento.')).toBeVisible();

  await page.goto(occurrenceUrl);
  await expect(page.getByText('Regularizar o horário das entregas')).toBeVisible();
});

test('comunicação: fiscal redige, gestor aprova e o envio é registrado', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto(occurrenceUrl);
  await page.getByRole('link', { name: 'Nova comunicação' }).click();
  await page.getByLabel(/^Destinatário/).fill('Preposto da contratada');
  await page.getByLabel(/^Assunto/).fill(subject);
  await page.getByLabel(/^Texto/).fill('Solicitamos esclarecimentos sobre o atraso nas entregas.');
  await page.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(page.getByText(/^Rascunho salvo\./)).toBeVisible();
  communicationUrl = page.url().split('?')[0]!;

  await page.getByRole('button', { name: 'Enviar para aprovação' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Enviada para aprovação do gestor.')).toBeVisible();
  // Quem redige não aprova.
  await expect(page.getByRole('button', { name: 'Aprovar' })).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, GESTOR);
  await page.goto(communicationUrl);
  await page.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect(page.getByText('Comunicação aprovada. Já pode ser enviada.')).toBeVisible();

  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  const send = page.getByRole('dialog');
  await send.getByLabel(/^Meio/).selectOption('oficio');
  await send.getByLabel('Número do ofício ou protocolo').fill(`OF-${suffix}`);
  await send.getByRole('button', { name: 'Confirmar envio' }).click();
  await expect(page.getByText('Envio registrado.')).toBeVisible();
});

test('a central leva às ocorrências abertas', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao');
  await page.getByRole('link', { name: /Ocorrências abertas/ }).click();
  await expect(page).toHaveURL(/\/fiscalizacao\/ocorrencias\?abertas=1/);
  await expect(page.getByText(description)).toBeVisible();
});

test('fiscal de outro contrato não vê a ocorrência nem a comunicação', async ({ page }) => {
  await signIn(page, OUTRO_FISCAL);
  await page.goto(occurrenceUrl);
  await expect(page.getByText('Não foi possível carregar esta tela.')).toBeVisible();
  await page.goto(communicationUrl);
  await expect(page.getByText('Não foi possível carregar esta tela.')).toBeVisible();
  await page.goto('/fiscalizacao/ocorrencias');
  await expect(page.getByText(description)).toHaveCount(0);
});
