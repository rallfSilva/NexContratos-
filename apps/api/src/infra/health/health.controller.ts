import { Public } from '../../common/policy/access-policy.decorators';
import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import type { HealthCheck } from '@nexmind/contracts';
import type { Response } from 'express';
import { API_VERSION, HealthService } from './health.service';

@Public()
@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Liveness: o processo está de pé. Não consulta dependências. */
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live(): Pick<HealthCheck, 'status' | 'service' | 'version'> {
    return { status: 'ok', service: 'api', version: API_VERSION };
  }

  /** Readiness: PostgreSQL e Redis respondem. 503 quando alguma dependência falha. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthCheck> {
    const result = await this.health.readiness();
    res.status(result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
