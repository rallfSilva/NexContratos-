import { createHash } from 'node:crypto';

/**
 * Identidade de DESENVOLVIMENTO. O `sub` do Keycloak é derivado do e-mail, de modo que o
 * seed do banco e o realm de desenvolvimento (gerado por `pnpm dev:realm`) combinam sem
 * nenhuma chamada entre os dois. Nunca use em produção.
 */
export function devSubject(email: string): string {
  const hex = createHash('sha1').update(`nexmind-dev:${email.toLowerCase()}`).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** Equipe NexMind fictícia para o Painel de plataforma. */
export const DEV_PLATFORM_USERS = [
  {
    email: 'plataforma@nexmind.invalid',
    fullName: '[FICTÍCIO] Paula Plataforma',
    role: 'platform_superadmin',
  },
  {
    email: 'suporte@nexmind.invalid',
    fullName: '[FICTÍCIO] Sérgio Suporte',
    role: 'platform_support',
  },
  {
    email: 'operacao@nexmind.invalid',
    fullName: '[FICTÍCIO] Olga Operação',
    role: 'platform_operations',
  },
  {
    email: 'comercial@nexmind.invalid',
    fullName: '[FICTÍCIO] Caio Comercial',
    role: 'platform_commercial',
  },
] as const;
