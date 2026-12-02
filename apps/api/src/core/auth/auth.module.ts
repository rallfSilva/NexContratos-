import { Global, Module } from '@nestjs/common';
import { createRemoteJWKSet } from 'jose';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AuthGuard } from './auth.guard';
import { JWKS_RESOLVER, JwtVerifier } from './jwt-verifier.service';

@Global()
@Module({
  providers: [
    {
      provide: JWKS_RESOLVER,
      inject: [ENV],
      // JWKS em cache; busca de novo só ao encontrar uma chave desconhecida (rotação), no máximo a cada 30 s.
      useFactory: (env: Env) =>
        createRemoteJWKSet(new URL(env.OIDC_JWKS_URL), {
          cooldownDuration: 30_000,
          cacheMaxAge: 600_000,
        }),
    },
    JwtVerifier,
    AuthGuard,
  ],
  exports: [JwtVerifier, AuthGuard, JWKS_RESOLVER],
})
export class AuthModule {}
