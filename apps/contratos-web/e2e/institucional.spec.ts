import { expect, test, type Page } from '@playwright/test';
import { adminMfaAvailable, resetOtp, signInAsAdmin } from './support/admin-mfa';

const PASSWORD = process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!';
const nav = (page: Page) => page.getByRole('navigation', { name: 'Navegação principal' });
const stamp = Date.now().toString().slice(-6);

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByTestId('tenant-name')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

// devolve o administrador ao estado inicial (TOTP ainda não cadastrado), que outros testes esperam
test.afterAll(async () => {
  if (adminMfaAvailable) await resetOtp();
});

test('autoridade competente consulta instituições, estrutura e perfis sem editar', async ({
  page,
}) => {
  await signIn(page, 'prefeito@norte.exemplo.invalid');

  await nav(page).getByRole('link', { name: 'Instituições' }).click();
  await expect(page.getByRole('heading', { name: 'Instituições' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nova entidade' })).toHaveCount(0);
  await page.getByRole('table', { name: 'Entidades do órgão' }).getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'Editar cadastro' })).toHaveCount(0);

  await nav(page).getByRole('link', { name: 'Estrutura organizacional' }).click();
  await expect(page.getByRole('heading', { name: 'Estrutura organizacional' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nova unidade' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'UBS Centro' }).first()).toBeVisible();

  await nav(page).getByRole('link', { name: 'Perfis e permissões' }).click();
  await page.getByRole('link', { name: 'Fiscal técnico' }).click();
  // a matriz aparece, mas só para leitura
  const box = page.getByRole('checkbox').first();
  await expect(box).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Salvar perfil' })).toHaveCount(0);

  // ordenação da lista de usuários pela API
  await nav(page).getByRole('link', { name: 'Usuários' }).click();
  await page.getByRole('link', { name: /^Nome/ }).click();
  await expect(page).toHaveURL(/ordem=name&direcao=desc/);
});

test('administrador cria unidade, convida servidor, atribui e retira perfil', async ({ page }) => {
  test.skip(!adminMfaAvailable, 'KEYCLOAK_ADMIN_CLIENT_SECRET não configurado');
  await signInAsAdmin(page);

  // estrutura: nova unidade abaixo de uma secretaria
  await nav(page).getByRole('link', { name: 'Estrutura organizacional' }).click();
  await page.getByRole('link', { name: 'Nova unidade' }).click();
  await page.getByLabel('Tipo').selectOption('setor');
  await page.getByLabel(/^Nome/).fill(`Setor de Teste E2E ${stamp}`);
  await page.getByLabel('Sigla').fill(`E2E${stamp.slice(-3)}`);
  await page.getByRole('button', { name: 'Cadastrar unidade' }).click();
  await expect(page.getByText('Unidade cadastrada.')).toBeVisible();

  // convite com lotação na unidade nova e perfil restrito a ela
  await nav(page).getByRole('link', { name: 'Usuários' }).click();
  await page.getByRole('link', { name: 'Convidar usuário' }).click();
  await page.getByLabel('Nome completo').fill(`Servidor Teste E2E ${stamp}`);
  await page.getByLabel('E-mail').fill(`e2e.${stamp}@norte.exemplo.invalid`);
  const lot = page.getByLabel('Lotação');
  const unitValue = await lot
    .locator('option', { hasText: `Setor de Teste E2E ${stamp}` })
    .getAttribute('value');
  await lot.selectOption(unitValue!);
  await page.getByLabel(/^Perfil/).selectOption({ label: 'Consulta' });
  await page.getByLabel('Alcance').selectOption(`unit:${unitValue}`);
  await page.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(page.getByText(/Convite enviado|Vínculo criado/)).toBeVisible();
  await expect(page.getByRole('heading', { name: `Servidor Teste E2E ${stamp}` })).toBeVisible();
  await expect(page.getByText('Convidado').first()).toBeVisible();

  // atribui um segundo perfil e retira em seguida, com motivo
  await page.getByRole('button', { name: 'Atribuir perfil' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Perfil/).selectOption({ label: 'Fiscal técnico' });
  await dialog.getByLabel('Motivo').fill('Designação para acompanhar a execução no setor.');
  await dialog.getByRole('button', { name: 'Atribuir' }).click();
  await expect(page.getByText('Perfil atribuído.')).toBeVisible();

  const row = page.getByRole('row', { name: /Fiscal técnico/ });
  await row.getByRole('button', { name: 'Retirar' }).click();
  await page.getByRole('dialog').getByLabel('Motivo').fill('Atribuição feita só para o teste.');
  await page.getByRole('dialog').getByRole('button', { name: 'Retirar perfil' }).click();
  await expect(page.getByText('Perfil retirado.')).toBeVisible();

  // histórico de acesso do servidor mostra as duas operações
  await expect(page.getByText(/Atribuiu um perfil: Fiscal técnico/)).toBeVisible();
  await expect(page.getByText(/Retirou um perfil: Fiscal técnico/)).toBeVisible();

  // cancelar o convite encerra o vínculo
  await page.getByRole('button', { name: 'Cancelar convite' }).click();
  await page.getByRole('dialog').getByLabel('Motivo').fill('Convite de teste automatizado.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar convite' }).click();
  await expect(page.getByText('Vínculo encerrado.')).toBeVisible();
});

test('administrador cria um perfil próprio com a matriz de permissões', async ({ page }) => {
  test.skip(!adminMfaAvailable, 'KEYCLOAK_ADMIN_CLIENT_SECRET não configurado');
  await signInAsAdmin(page);
  await nav(page).getByRole('link', { name: 'Perfis e permissões' }).click();
  await page.getByRole('link', { name: 'Novo perfil' }).click();
  await page.getByLabel('Nome do perfil').fill(`Apoio E2E ${stamp}`);
  await page.getByLabel('Filtrar permissões').fill('core:user:read');
  await page.getByRole('checkbox', { name: /Listar e ver usuários/ }).check();
  await page.getByLabel('Motivo').fill('Perfil de apoio criado pelo teste automatizado.');
  await page.getByRole('button', { name: 'Criar perfil' }).click();
  await expect(page.getByText('Perfil criado.')).toBeVisible();
  await expect(page.getByText('1 marcadas')).toBeVisible();

  await page.getByRole('button', { name: 'Arquivar' }).click();
  await page.getByRole('dialog').getByLabel('Motivo').fill('Perfil criado só para o teste.');
  await page.getByRole('dialog').getByRole('button', { name: 'Arquivar' }).click();
  await expect(page.getByText('Perfil arquivado.')).toBeVisible();
});
