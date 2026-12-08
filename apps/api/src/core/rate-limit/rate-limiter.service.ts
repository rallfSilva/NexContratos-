import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { REDIS } from '../../infra/redis/redis.module';

/** O que o limitador precisa do Redis (facilita o teste com um substituto). */
export interface RateLimitStore {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface RateLimitHit {
  allowed: boolean;
  count: number;
  /** Segundos até a janela recomeçar. */
  retryAfterSeconds: number;
}

/**
 * Janela fixa atômica: o primeiro acesso da janela cria a chave com validade; os seguintes só
 * somam. Devolve a contagem e o tempo restante.
 */
const SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {c, ttl}
`;

/**
 * Limite de requisições compartilhado entre as instâncias da API (Redis). O identificador (IP ou
 * conta) entra na chave como hash, para não guardar dado pessoal em claro.
 *
 * Se o Redis falhar, a requisição passa e o erro vai para o log (no máximo uma vez por minuto):
 * o limite protege contra abuso, e a indisponibilidade dele não pode derrubar o portal.
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);
  private lastFailureLog = 0;

  /** Sem Redis no módulo (testes que não importam o RedisModule), nada é contado. */
  constructor(@Optional() @Inject(REDIS) private readonly redis?: RateLimitStore) {}

  async hit(
    bucket: string,
    identity: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitHit> {
    const digest = createHash('sha256').update(identity).digest('hex').slice(0, 32);
    const key = `nexmind:rl:${bucket}:${digest}`;
    try {
      if (!this.redis) throw new Error('Redis não configurado no módulo');
      const [count, ttl] = (await this.redis.eval(SCRIPT, 1, key, windowSeconds)) as [
        number,
        number,
      ];
      return {
        allowed: count <= limit,
        count,
        retryAfterSeconds: Math.max(1, Number(ttl) || windowSeconds),
      };
    } catch (err) {
      const now = Date.now();
      if (now - this.lastFailureLog > 60_000) {
        this.lastFailureLog = now;
        this.logger.error(
          { err },
          'Limite de requisições indisponível (Redis); requisições liberadas sem contagem.',
        );
      }
      return { allowed: true, count: 0, retryAfterSeconds: 0 };
    }
  }
}
