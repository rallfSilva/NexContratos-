import { Controller, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { RateLimit, RateLimitGuard } from './rate-limit.guard';
import { type RateLimitStore, RateLimiterService } from './rate-limiter.service';

/** Substituto do Redis com a mesma semântica do script (janela fixa por chave). */
function fakeStore(now: () => number) {
  const keys = new Map<string, { count: number; expiresAt: number }>();
  const store: RateLimitStore & { keys: typeof keys } = {
    keys,
    eval: vi.fn(async (_script: string, _n: number, key: string | number, win: string | number) => {
      const k = String(key);
      const current = keys.get(k);
      if (!current || current.expiresAt <= now()) {
        keys.set(k, { count: 1, expiresAt: now() + Number(win) * 1000 });
        return [1, Number(win)];
      }
      current.count += 1;
      return [current.count, Math.ceil((current.expiresAt - now()) / 1000)];
    }),
  };
  return store;
}

const env = {
  PORTAL_RATE_LIMIT_PER_MINUTE: 3,
  PORTAL_RATE_LIMIT_IP_PER_MINUTE: 5,
  PORTAL_UPLOAD_LIMIT_PER_HOUR: 2,
  PORTAL_UPLOAD_IP_LIMIT_PER_HOUR: 10,
} as Env;

@Controller()
class Rotas {
  @Get('livre')
  livre() {}
  @RateLimit('portal')
  @Get('portal')
  portal() {}
  @RateLimit('portal', 'portal-upload')
  @Get('envio')
  envio() {}
}

function context(handler: keyof Rotas, req: Record<string, unknown>) {
  const setHeader = vi.fn();
  const ctx = {
    getHandler: () => Rotas.prototype[handler],
    getClass: () => Rotas,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader }) }),
  };
  return { ctx: ctx as never, setHeader };
}

function setup() {
  let clock = 1_000_000;
  const store = fakeStore(() => clock);
  const limiter = new RateLimiterService(store);
  const guard = new RateLimitGuard(new Reflector(), limiter, env);
  return { guard, store, advance: (ms: number) => (clock += ms) };
}

describe('RateLimiterService', () => {
  it('conta na janela, recusa acima do limite e recomeça depois dela', async () => {
    let clock = 0;
    const limiter = new RateLimiterService(fakeStore(() => clock));
    expect((await limiter.hit('b', 'x', 2, 60)).allowed).toBe(true);
    expect((await limiter.hit('b', 'x', 2, 60)).allowed).toBe(true);
    const third = await limiter.hit('b', 'x', 2, 60);
    expect(third).toMatchObject({ allowed: false, count: 3 });
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
    clock += 61_000;
    expect((await limiter.hit('b', 'x', 2, 60)).allowed).toBe(true);
  });

  it('guarda o identificador como hash, nunca em claro', async () => {
    const store = fakeStore(() => 0);
    await new RateLimiterService(store).hit('portal:ip', 'ip:200.1.2.3', 5, 60);
    const [key] = [...store.keys.keys()];
    expect(key).toMatch(/^nexmind:rl:portal:ip:[0-9a-f]{32}$/);
    expect(key).not.toContain('200.1.2.3');
  });

  it('sem Redis, ou com o Redis fora do ar, libera a requisição', async () => {
    expect((await new RateLimiterService(undefined).hit('b', 'x', 1, 60)).allowed).toBe(true);
    const broken = { eval: vi.fn(async () => Promise.reject(new Error('ECONNREFUSED'))) };
    const limiter = new RateLimiterService(broken);
    for (let i = 0; i < 3; i++) expect((await limiter.hit('b', 'x', 1, 60)).allowed).toBe(true);
  });
});

describe('RateLimitGuard', () => {
  it('rota sem @RateLimit não conta nada', async () => {
    const { guard, store } = setup();
    for (let i = 0; i < 20; i++) {
      await expect(guard.canActivate(context('livre', { ip: '1.1.1.1' }).ctx)).resolves.toBe(true);
    }
    expect(store.eval).not.toHaveBeenCalled();
  });

  it('por conta: a quarta requisição no minuto dá 429 com Retry-After', async () => {
    const { guard } = setup();
    const req = { ip: '1.1.1.1', auth: { subject: 'externo-1' } };
    for (let i = 0; i < 3; i++) await guard.canActivate(context('portal', req).ctx);
    const { ctx, setHeader } = context('portal', req);
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ code: 'rateLimited' });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.stringMatching(/^\d+$/));
  });

  it('outra conta no mesmo IP segue até o limite por IP', async () => {
    const { guard } = setup();
    const a = { ip: '1.1.1.1', auth: { subject: 'a' } };
    const b = { ip: '1.1.1.1', auth: { subject: 'b' } };
    for (let i = 0; i < 3; i++) await guard.canActivate(context('portal', a).ctx);
    await expect(guard.canActivate(context('portal', b).ctx)).resolves.toBe(true);
    await expect(guard.canActivate(context('portal', b).ctx)).resolves.toBe(true);
    // Sexta requisição do mesmo IP no minuto: passa do limite por IP (5).
    await expect(guard.canActivate(context('portal', b).ctx)).rejects.toMatchObject({
      code: 'rateLimited',
    });
  });

  it('sem token, conta só por IP', async () => {
    const { guard } = setup();
    for (let i = 0; i < 5; i++) await guard.canActivate(context('portal', { ip: '2.2.2.2' }).ctx);
    await expect(guard.canActivate(context('portal', { ip: '2.2.2.2' }).ctx)).rejects.toMatchObject(
      { code: 'rateLimited' },
    );
  });

  it('envio de arquivo tem limite próprio por hora, que não volta em um minuto', async () => {
    const { guard, advance } = setup();
    const req = { ip: '3.3.3.3', auth: { subject: 'externo-2' } };
    await guard.canActivate(context('envio', req).ctx);
    await guard.canActivate(context('envio', req).ctx);
    advance(61_000);
    await expect(guard.canActivate(context('envio', req).ctx)).rejects.toMatchObject({
      code: 'rateLimited',
    });
    advance(3_600_000);
    await expect(guard.canActivate(context('envio', req).ctx)).resolves.toBe(true);
  });
});
