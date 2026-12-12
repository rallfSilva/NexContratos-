import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  PASSWORD,
  createRequest,
  portalSetupAvailable,
  preparePortal,
} from './support/portal-setup';

/**
 * Portal do Contratado (fase 13), ponta a ponta e a 360 px: o setor de contratos convida e
 * concede; a contratada entra, recebe o aviso da solicitação, responde com arquivo; o servidor
 * analisa e aprova; a contratada recebe o aviso do resultado. Precisa da pilha completa com
 * PORTAL_ENABLED=true e do portal-web no ar (E2E_PORTAL_URL, padrão http://localhost:3002).
 */
const PORTAL = process.env.E2E_PORTAL_URL ?? 'http://localhost:3002';
const STAFF = 'contratos@norte.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

test.use({ viewport: { width: 360, height: 740 } });
test.skip(
  !portalSetupAvailable,
  'precisa de PORTAL_ENABLED=true e KEYCLOAK_ADMIN_CLIENT_SECRET no ambiente',
);

async function keycloakLogin(page: Page, email: string) {
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
}

/** Código TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) a partir do segredo em base32. */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/[\s=]/g, '').toUpperCase()) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** PORTAL_MFA_REQUIRED (padrão): no primeiro acesso a contratada cadastra o autenticador. */
async function enrollTotp(page: Page) {
  await page.getByRole('link', { name: /Não foi possível ler o código QR/ }).click();
  const secret = (await page.locator('#kc-totp-secret-key').innerText()).trim();
  await page.locator('#totp').fill(totp(secret));
  await page.locator('#userLabel').fill('E2E');
  await page.locator('#saveTOTPBtn').click();
}

async function noSideScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    `rolagem lateral em ${page.url()}`,
  ).toBe(true);
}

test('contratada responde à solicitação pelo portal e o órgão analisa', async ({ browser }) => {
  const scenario = await preparePortal(STAFF);

  // Contratada: primeira entrada no portal.
  const external = await browser.newPage();
  await external.goto(`${PORTAL}/entrar`);
  await external.getByRole('link', { name: 'Entrar' }).click();
  await keycloakLogin(external, scenario.email);
  await enrollTotp(external);
  await expect(external.getByTestId('portal-banner')).toBeVisible();
  await noSideScroll(external);
  await external.goto(`${PORTAL}/contratos`);
  await expect(external.getByRole('link', { name: scenario.contractNumber })).toBeVisible();
  await noSideScroll(external);

  // O órgão faz a solicitação; o aviso chega no portal, uma vez só.
  const request = await createRequest(scenario.contractId, STAFF);
  await external.goto(`${PORTAL}/avisos`);
  const notice = external.getByRole('button', {
    name: new RegExp(`Nova solicitação ${request.code}`),
  });
  await expect(notice).toHaveCount(1);
  await noSideScroll(external);
  await notice.click();
  await expect(external).toHaveURL(new RegExp(`/solicitacoes/${request.id}`));
  await expect(external.getByText(request.title).first()).toBeVisible();
  await external.locator('#arquivos').setInputFiles({
    name: 'certidao.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  await external.getByRole('button', { name: 'Enviar resposta' }).click();
  await expect(external.getByRole('status')).toContainText(/resposta/i);
  await noSideScroll(external);

  // Servidor, também no celular: vê o documento e aprova.
  const internal = await browser.newPage();
  await internal.goto('/');
  await internal.getByRole('link', { name: 'Entrar' }).click();
  await keycloakLogin(internal, STAFF);
  await expect(internal.getByTestId('tenant-name')).toBeAttached();
  await internal.goto(`/contratos/${scenario.contractId}?aba=portal`);
  const docs = internal.getByRole('heading', { name: 'Documentos enviados pela contratada' });
  await expect(docs).toBeVisible();
  await internal
    .getByRole('listitem')
    .filter({ hasText: 'certidao.pdf' })
    .filter({ hasText: request.code })
    .getByRole('button', { name: 'Analisar' })
    .click();
  const dialog = internal.getByRole('dialog');
  await dialog.getByLabel('Resultado').selectOption('aprovado');
  await dialog.getByRole('button', { name: 'Registrar análise' }).click();
  await expect(internal.getByText(/Análise do documento registrada/)).toBeVisible();
  await noSideScroll(internal);

  // A contratada recebe o resultado.
  await external.goto(`${PORTAL}/avisos`);
  await expect(
    external.getByRole('button', { name: /certidao\.pdf.*foi aprovado|foi aprovado/ }).first(),
  ).toBeVisible();
});
