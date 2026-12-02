import { Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule, ENV } from './config/config.module';
import type { Env } from './config/env';
import { CoreModule } from './core/core.module';
import { ContractsModule } from './products/contracts/contracts.module';
import { DatabaseModule } from './infra/database/database.module';
import { HealthModule } from './infra/health/health.module';
import { RedisModule } from './infra/redis/redis.module';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          level: env.LOG_LEVEL,
          // correlation id: reaproveita o cabeçalho da borda ou gera um novo
          genReqId: (req, res) => {
            const incoming = req.headers['x-correlation-id'];
            const id =
              typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
            res.setHeader('x-correlation-id', id);
            return id;
          },
          customProps: (req) => ({ correlationId: req.id }),
          redact: ['req.headers.authorization', 'req.headers.cookie'],
          transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
        },
      }),
    }),
    DatabaseModule,
    RedisModule,
    HealthModule,
    CoreModule,
    ContractsModule,
  ],
})
export class AppModule {}
