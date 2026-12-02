import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

/**
 * Entrada do administrador, que tem TOTP obrigatório (ADR-003). Antes de entrar, apaga o TOTP
 * do usuário de desenvolvimento pela Admin API do Keycloak (conta de serviço da API), cadastra um
 * novo pela tela do Keycloak lendo o segredo no modo manual e responde com o código calculado.
 */
const KC = process.env.KEYCLOAK_ADMIN_URL ?? 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM ?? 'nexmind';
const CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID ?? 'nexmind-api-admin';
const SECRET = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;

export const adminMfaAvailable = Boolean(SECRET);

async function adminToken(): Promise<string> {
  const res = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CLIENT_ID,
      client_secret: SECRET ?? '',
    }),
  });
  expect(res.ok, 'token da conta de serviço do Keycloak').toBe(true);
  return ((await res.json()) as { access_token: string }).access_token;
}

/** Apaga o TOTP do usuário: o próximo login volta a pedir o cadastro do autenticador. */
export async function resetOtp(email = 'admin@norte.exemplo.invalid') {
  const token = await adminToken();
  const headers = { authorization: `Bearer ${token}` };
  const base = `${KC}/admin/realms/${REALM}/users`;
  const users = (await (
    await fetch(`${base}?email=${encodeURIComponent(email)}&exact=true`, { headers })
  ).json()) as { id: string }[];
  const id = users[0]!.id;
  const creds = (await (await fetch(`${base}/${id}/credentials`, { headers })).json()) as {
    id: string;
    type: string;
  }[];
  for (const c of creds.filter((c) => c.type === 'otp')) {
    await fetch(`${base}/${id}/credentials/${c.id}`, { method: 'DELETE', headers });
  }
}

function base32(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/[\s=]/g, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((b) => Number.parseInt(b, 2)));
}

/** Código TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s), a política padrão do Keycloak. */
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

export async function signInAsAdmin(page: Page, email = 'admin@norte.exemplo.invalid') {
  await resetOtp(email);
  await page.goto('/');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(process.env.DEV_USER_PASSWORD ?? 'Dev-Nexmind-2026!');
  await page.locator('#kc-login').click();
  await page.locator('a#mode-manual, a[href*="mode=manual"]').first().click();
  const secret = (await page.locator('#kc-totp-secret-key').innerText()).trim();
  await page.locator('#totp').fill(totp(secret));
  await page.locator('#saveTOTPBtn, input[type=submit], button[type=submit]').first().click();
  await expect(page.getByTestId('tenant-name')).toBeVisible();
}
