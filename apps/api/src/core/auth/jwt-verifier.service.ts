import { Inject, Injectable } from '@nestjs/common';
import { type JWTVerifyGetKey, jwtVerify } from 'jose';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import type { AuthIdentity } from './auth.types';

export const JWKS_RESOLVER = Symbol('JWKS_RESOLVER');

/** Valida emissor, audiência, assinatura (JWKS em cache) e validade do access token. */
@Injectable()
export class JwtVerifier {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(JWKS_RESOLVER) private readonly jwks: JWTVerifyGetKey,
  ) {}

  async verify(token: string): Promise<AuthIdentity> {
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.env.OIDC_ISSUER_URL,
      audience: this.env.OIDC_AUDIENCE,
      // Só algoritmos assimétricos: nunca aceita HS* nem "none".
      algorithms: ['RS256', 'RS384', 'RS512', 'PS256', 'ES256', 'ES384'],
      clockTolerance: 5,
      requiredClaims: ['sub', 'exp'],
    });
    if (payload.typ !== undefined && payload.typ !== 'Bearer') {
      throw new Error('o token não é um access token');
    }
    return {
      subject: payload.sub as string,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: payload.email_verified === true,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      clientId: typeof payload.azp === 'string' ? payload.azp : undefined,
      amr: Array.isArray(payload.amr)
        ? payload.amr.filter((v): v is string => typeof v === 'string')
        : [],
    };
  }
}
