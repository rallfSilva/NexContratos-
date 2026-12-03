import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const OUTRO_FISCAL = 'fiscal.adm@norte.exemplo.invalid';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  // No celular o nome do órgão fica no menu recolhido: basta estar na página.
  await expect(page.getByTestId('tenant-name')).toBeAttached();
}

async function selectByText(page: Page, label: string | RegExp, text: string) {
  const select = page.getByLabel(label, { exact: typeof label === 'string' });
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

/** JPEG mínimo válido (1x1), suficiente para o reconhecimento pelo conteúdo. */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);

const objective = `Conferir serviços de TI (E2E ${Date.now().toString().slice(-6)})`;

test.describe.configure({ mode: 'serial' });

// Celular: o modo campo precisa caber na tela e ter alvos de toque grandes.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

let inspectionUrl = '';

test('fiscal agenda, inicia, responde o roteiro, anexa foto e conclui no celular', async ({
  page,
}) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao');
  await expect(page.getByRole('heading', { name: 'Fiscalização', level: 1 })).toBeVisible();

  await page.getByRole('link', { name: 'Agendar inspeção' }).click();
  await selectByText(page, 'Contrato', '014/2026');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('heading', { name: 'Agendar inspeção' })).toBeVisible();
  await page.getByRole('button', { name: 'Agendar inspeção' }).click();
  await expect(page.getByText('informe o objetivo')).toBeVisible();

  await page.getByLabel(/^Objetivo/).fill(objective);
  await page.getByLabel('Local', { exact: true }).fill('Secretaria de Saúde');
  await selectByText(page, 'Roteiro (checklist)', 'Tecnologia da informação');
  await page.getByRole('button', { name: 'Agendar inspeção' }).click();
  await expect(page.getByText('Inspeção agendada.')).toBeVisible();
  inspectionUrl = page.url();

  await page.getByRole('button', { name: 'Iniciar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Iniciar' }).click();
  await expect(page.getByText('Inspeção iniciada.')).toBeVisible();

  const questions = page.locator('li[id^="pergunta-"]');
  await expect(questions).toHaveCount(6);
  for (let n = 0; n < 6; n++) {
    const q = questions.nth(n);
    if ((await q.getByText('Conforme', { exact: true }).count()) > 0) {
      await q.getByText('Conforme', { exact: true }).click();
    } else if ((await q.getByLabel(/^Valor/).count()) > 0) {
      await q.getByLabel(/^Valor/).fill('2');
    } else {
      await q.getByLabel('Resposta').fill('Sem outras observações.');
    }
    await q.getByRole('button', { name: 'Salvar resposta' }).click();
    await expect(q.getByText('Resposta salva.')).toBeVisible();
  }

  // Sem rolagem horizontal no celular.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await page.getByLabel(/^Foto ou arquivo/).setInputFiles({
    name: 'servidor.jpg',
    mimeType: 'image/jpeg',
    buffer: JPEG,
  });
  await page.getByLabel('Descrição', { exact: true }).fill('Sala dos servidores');
  await page.getByRole('button', { name: 'Enviar evidência' }).click();
  await expect(page.getByText('Evidência enviada.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Sala dos servidores' })).toBeVisible();
  await expect(page.getByText(/SHA-256 [0-9a-f]{64}/)).toBeVisible();

  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Concluir inspeção' }).click();
  await expect(page.getByText('Inspeção concluída.')).toBeVisible();
  await expect(page.getByText('Conforme').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar evidência' })).toHaveCount(0);
});

test('a inspeção aparece no calendário do mês', async ({ page }) => {
  await signIn(page, FISCAL);
  await page.goto('/fiscalizacao/inspecoes?visao=calendario');
  const id = inspectionUrl.split('/').pop()!.split('?')[0]!;
  // Agendada para amanhã: pode cair no mês seguinte.
  if ((await page.locator(`a[href="/fiscalizacao/inspecoes/${id}"]`).count()) === 0) {
    await page.getByRole('link', { name: 'Próximo ›' }).click();
  }
  await expect(
    page.locator(`a[href="/fiscalizacao/inspecoes/${id}"]:visible`).first(),
  ).toBeVisible();
});

test('fiscal de outro contrato não vê a inspeção', async ({ page }) => {
  await signIn(page, OUTRO_FISCAL);
  await page.goto(inspectionUrl.split('?')[0]!);
  await expect(page.getByText('Não foi possível carregar esta tela.')).toBeVisible();
  await page.goto('/fiscalizacao/inspecoes');
  await expect(page.getByText(objective)).toHaveCount(0);
});
