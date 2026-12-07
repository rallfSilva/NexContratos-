import { HttpException } from '@nestjs/common';

/** Códigos de erro estáveis da API (parte do contrato). O `type` RFC 7807 deriva do código. */
export const PROBLEM_CODES = {
  unauthenticated: { status: 401, title: 'Autenticação necessária' },
  invalidToken: { status: 401, title: 'Token inválido ou expirado' },
  forbidden: { status: 403, title: 'Acesso negado' },
  identityUnknown: { status: 403, title: 'Usuário sem vínculo com a plataforma' },
  userBlocked: { status: 403, title: 'Usuário bloqueado' },
  tenantRequired: { status: 409, title: 'Escolha o órgão' },
  tenantForbidden: { status: 403, title: 'Sem vínculo ativo com o órgão informado' },
  tenantContextMissing: { status: 500, title: 'Rota sem contexto de órgão' },
  moduleNotEnabled: { status: 403, title: 'Módulo não contratado ou inativo para este órgão' },
  permissionDenied: { status: 403, title: 'Permissão insuficiente' },
  segregationOfDuties: { status: 403, title: 'Segregação de funções' },
  validation: { status: 422, title: 'Dados inválidos' },
  notFound: { status: 404, title: 'Não encontrado' },
  conflict: { status: 409, title: 'Registro duplicado' },
  invalidState: { status: 409, title: 'Operação não permitida na situação atual' },
  unavailable: { status: 503, title: 'Recurso indisponível neste ambiente' },
  aiBlocked: { status: 409, title: 'NexMind AI indisponível para este pedido' },
  aiRateLimited: { status: 429, title: 'Limite de uso do NexMind AI' },
  aiProviderFailed: { status: 502, title: 'O provedor de IA não respondeu' },
  mfaRequired: { status: 403, title: 'Verificação em duas etapas obrigatória' },
  rateLimited: { status: 429, title: 'Muitas requisições' },
  tenantReadOnly: { status: 423, title: 'Órgão em modo somente leitura' },
  limitReached: { status: 409, title: 'Limite contratado atingido' },
  internal: { status: 500, title: 'Erro interno' },
} as const;

export type ProblemCode = keyof typeof PROBLEM_CODES;

export const PROBLEM_TYPE_PREFIX = 'urn:nexmind:problem:';

/** Converte `moduleNotEnabled` em `module-not-enabled`. */
export function problemSlug(code: ProblemCode): string {
  return code.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

export class ProblemException extends HttpException {
  constructor(
    readonly code: ProblemCode,
    readonly detail?: string,
    readonly extensions?: Record<string, unknown>,
  ) {
    super(PROBLEM_CODES[code].title, PROBLEM_CODES[code].status);
  }
}
