import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ProblemDetails } from '@nexmind/contracts';
import type { Request, Response } from 'express';
import {
  PROBLEM_CODES,
  PROBLEM_TYPE_PREFIX,
  ProblemException,
  type ProblemCode,
  problemSlug,
} from './problem.exception';

const STATUS_TO_CODE: Record<number, ProblemCode> = {
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'notFound',
  422: 'validation',
};

/**
 * Filtro global: toda resposta de erro sai como application/problem+json (RFC 7807), com o
 * correlation id da requisição. Detalhes internos de erros inesperados nunca vão ao cliente.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    let code: ProblemCode = 'internal';
    let detail: string | undefined;
    let extensions: Record<string, unknown> | undefined;

    if (exception instanceof ProblemException) {
      code = exception.code;
      detail = exception.detail;
      extensions = exception.extensions;
    } else if (exception instanceof HttpException) {
      code = STATUS_TO_CODE[exception.getStatus()] ?? 'internal';
      if (!(exception.getStatus() in STATUS_TO_CODE)) {
        // Erros HTTP sem código próprio (ex.: 400, 429) mantêm o status original.
        this.send(res, req, {
          type: `${PROBLEM_TYPE_PREFIX}http-${exception.getStatus()}`,
          title: exception.message,
          status: exception.getStatus(),
          instance: req.originalUrl,
        });
        return;
      }
    } else {
      this.logger.error({ err: exception, correlationId: req.id }, 'erro não tratado');
    }

    const definition = PROBLEM_CODES[code];
    this.send(res, req, {
      type: `${PROBLEM_TYPE_PREFIX}${problemSlug(code)}`,
      title: definition.title,
      status: definition.status,
      ...(detail ? { detail } : {}),
      instance: req.originalUrl,
      ...extensions,
    });
  }

  private send(res: Response, req: Request, body: ProblemDetails & Record<string, unknown>): void {
    const correlationId = typeof req.id === 'string' ? req.id : undefined;
    res
      .status(body.status)
      .type('application/problem+json')
      .json({ ...body, ...(correlationId ? { correlationId } : {}) });
  }
}
