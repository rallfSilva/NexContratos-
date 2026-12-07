import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ProblemException } from '../../common/problem/problem.exception';
import type { IdentityProvisioner } from './identity-provisioner';

/**
 * Keycloak Admin REST API com a conta de serviço `KEYCLOAK_ADMIN_CLIENT_ID` (papéis
 * `realm-management`: view-users e manage-users). Nenhuma senha passa pela API: o próprio
 * Keycloak manda o e-mail com as ações VERIFY_EMAIL e UPDATE_PASSWORD.
 */
@Injectable()
export class KeycloakAdminService implements IdentityProvisioner {
  private readonly logger = new Logger(KeycloakAdminService.name);
  private token: { value: string; expiresAt: number } | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get configured(): boolean {
    return Boolean(
      this.env.KEYCLOAK_ADMIN_URL &&
      this.env.KEYCLOAK_ADMIN_CLIENT_ID &&
      this.env.KEYCLOAK_ADMIN_CLIENT_SECRET,
    );
  }

  async findByEmail(email: string): Promise<string | null> {
    const res = await this.call(`/users?exact=true&email=${encodeURIComponent(email)}`);
    const users = (await res.json()) as { id: string }[];
    return users[0]?.id ?? null;
  }

  async create(input: { email: string; fullName: string }): Promise<string> {
    // O validador de nomes do Keycloak recusa símbolos; o nome completo fica na NexMind.
    const clean = input.fullName.replace(/[^\p{L}\p{M}' .-]/gu, ' ').trim();
    const [firstName, ...rest] = clean.split(/\s+/);
    const res = await this.call('/users', {
      method: 'POST',
      body: JSON.stringify({
        username: input.email,
        email: input.email,
        firstName,
        lastName: rest.join(' '),
        enabled: true,
        emailVerified: false,
      }),
    });
    const location = res.headers.get('location') ?? '';
    const id = location.slice(location.lastIndexOf('/') + 1);
    if (!id) throw new Error('o Keycloak não devolveu o id do usuário criado');
    return id;
  }

  async sendActivation(subject: string, target: 'tenant' | 'platform' = 'tenant'): Promise<void> {
    const platform = target === 'platform';
    const params = new URLSearchParams({
      client_id: platform ? this.env.PLATFORM_INVITE_CLIENT_ID : this.env.INVITE_CLIENT_ID,
      lifespan: '259200',
    });
    const redirect = platform
      ? this.env.PLATFORM_INVITE_REDIRECT_URL
      : this.env.INVITE_REDIRECT_URL;
    if (redirect) params.set('redirect_uri', redirect);
    await this.call(`/users/${encodeURIComponent(subject)}/execute-actions-email?${params}`, {
      method: 'PUT',
      body: JSON.stringify(['VERIFY_EMAIL', 'UPDATE_PASSWORD']),
    });
  }

  async requireMfa(subject: string): Promise<void> {
    const role = (await (await this.call('/roles/mfa-required')).json()) as {
      id: string;
      name: string;
    };
    await this.call(`/users/${encodeURIComponent(subject)}/role-mappings/realm`, {
      method: 'POST',
      body: JSON.stringify([{ id: role.id, name: role.name }]),
    });
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.configured) throw new ProblemException('unavailable', 'Keycloak não configurado.');
    const base = `${this.env.KEYCLOAK_ADMIN_URL!.replace(/\/$/, '')}/admin/realms/${this.env.KEYCLOAK_REALM}`;
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${await this.accessToken()}`,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.error(
        { status: res.status, path, body: body.slice(0, 300) },
        'falha no Keycloak',
      );
      if (res.status === 409) {
        throw new ProblemException('conflict', 'Já existe uma conta com este e-mail no provedor.');
      }
      throw new ProblemException(
        'unavailable',
        'O provedor de identidade não respondeu como esperado.',
      );
    }
    return res;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 10_000) return this.token.value;
    const base = this.env.KEYCLOAK_ADMIN_URL!.replace(/\/$/, '');
    const res = await fetch(
      `${base}/realms/${this.env.KEYCLOAK_REALM}/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.env.KEYCLOAK_ADMIN_CLIENT_ID!,
          client_secret: this.env.KEYCLOAK_ADMIN_CLIENT_SECRET!,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      this.logger.error({ status: res.status }, 'conta de serviço do Keycloak recusada');
      throw new ProblemException(
        'unavailable',
        'O provedor de identidade recusou a conta de serviço.',
      );
    }
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }
}
