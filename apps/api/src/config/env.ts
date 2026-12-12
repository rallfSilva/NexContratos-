import { z } from 'zod';

/**
 * Variáveis de ambiente da API, validadas na inicialização.
 * A aplicação não sobe com configuração inválida.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3333),
  API_CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:3001,http://localhost:3002')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Painel NexMind: conexão com o papel de plataforma. Sem ela, as rotas /v1/platform ficam indisponíveis. */
  DATABASE_PLATFORM_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  OIDC_ISSUER_URL: z.url(),
  OIDC_AUDIENCE: z.string().min(1).default('api'),
  OIDC_JWKS_URL: z.url(),
  /**
   * Chave AES-256 (32 bytes em base64) para CPF e dados bancários. Sem ela, os cadastros que
   * guardam esses dados respondem 503 em vez de gravar em claro.
   */
  DATA_ENCRYPTION_KEY: z.preprocess(
    // Variável vazia (ex.: repassada pelo Compose sem valor) conta como ausente.
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'precisa ter 32 bytes em base64')
      .optional(),
  ),
  /**
   * Rotação da chave de cifragem: identificador da chave atual (vai no valor cifrado) e chaves
   * anteriores, só para leitura, no formato `id:base64,id:base64`. O índice cego (busca e
   * unicidade de CPF) continua derivado da chave de `DATA_ENCRYPTION_INDEX_KEY_ID` até ser
   * recalculado; por padrão, a atual.
   */
  DATA_ENCRYPTION_KEY_ID: z
    .string()
    .regex(/^[a-z0-9_-]{1,20}$/i)
    .default('k1'),
  DATA_ENCRYPTION_PREVIOUS_KEYS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .refine(
        (v) =>
          v
            .split(',')
            .every(
              (pair) =>
                /^[a-z0-9_-]{1,20}:/i.test(pair) &&
                Buffer.from(pair.split(':')[1] ?? '', 'base64').length === 32,
            ),
        'use id:chave-base64 (32 bytes), separados por vírgula',
      )
      .optional(),
  ),
  DATA_ENCRYPTION_INDEX_KEY_ID: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z0-9_-]{1,20}$/i)
      .optional(),
  ),
  /** Conta de serviço do Keycloak para criar usuários e enviar o e-mail de ativação. */
  KEYCLOAK_ADMIN_URL: z.url().optional(),
  KEYCLOAK_REALM: z.string().min(1).default('nexmind'),
  KEYCLOAK_ADMIN_CLIENT_ID: z.string().min(1).optional(),
  KEYCLOAK_ADMIN_CLIENT_SECRET: z.string().min(1).optional(),
  /** Cliente e endereço para onde o e-mail de ativação leva depois de definir a senha. */
  INVITE_CLIENT_ID: z.string().min(1).default('contratos-web'),
  INVITE_REDIRECT_URL: z.url().optional(),
  /** Convite da equipe NexMind: leva ao Painel NexMind. */
  PLATFORM_INVITE_CLIENT_ID: z.string().min(1).default('admin'),
  PLATFORM_INVITE_REDIRECT_URL: z.url().optional(),
  /** Armazenamento de arquivos (API S3: SeaweedFS no desenvolvimento). Sem ele, uploads dão 503. */
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(3).default('nexmind-files'),
  /**
   * Antivírus dos arquivos recebidos: "worker" guarda o arquivo como pendente e o worker o
   * verifica no ClamAV antes de liberar o download; "off" libera na hora (desenvolvimento).
   */
  ANTIVIRUS_MODE: z.enum(['off', 'worker']).default('off'),
  /**
   * Portal do Contratado (fase 13). Desligado por padrão. Em produção, a API recusa subir com o
   * portal ligado e `ANTIVIRUS_MODE=off`, porque a contratada envia arquivos.
   */
  PORTAL_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Cliente Keycloak do portal: só tokens dele entram em /v1/portal, e nunca nas rotas internas. */
  PORTAL_CLIENT_ID: z.string().min(1).default('portal-contratado'),
  /**
   * Avisos por e-mail do portal (fase 13, entrega 6): para a contratada e para gestor e fiscais
   * nos eventos do portal. Desligado por padrão: sem servidor de e-mail configurado, os avisos
   * ficam só no sistema. O e-mail leva só o aviso e o link, nunca conteúdo nem anexo.
   */
  PORTAL_EMAIL_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Endereço do portal (`apps/portal-web`) para os links dos e-mails à contratada. */
  PORTAL_APP_URL: z.url().optional(),
  /** Endereço do NexContratos (`apps/contratos-web`) para os links dos e-mails internos. */
  CONTRACTS_APP_URL: z.url().optional(),
  /** Para onde o e-mail de ativação da contratada leva depois de definir senha e MFA. */
  PORTAL_INVITE_REDIRECT_URL: z.url().optional(),
  /**
   * Exige segundo fator (claim `amr` com `otp`) da pessoa externa. Padrão: ligado em produção,
   * desligado fora dela.
   */
  PORTAL_MFA_REQUIRED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  /** Limite de requisições do portal por conta e por IP, por minuto (Redis, janela fixa). */
  PORTAL_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(120),
  PORTAL_RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(300),
  /** Envios de arquivo pela contratada por conta e por IP, por hora. */
  PORTAL_UPLOAD_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(30),
  PORTAL_UPLOAD_IP_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(120),
  /**
   * Valor do `trust proxy` do Express, para o IP real chegar atrás do balanceador (ex.: `1` para
   * um salto, `loopback`, ou uma lista de sub-redes). Sem valor, o IP é o da conexão.
   */
  API_TRUST_PROXY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  /**
   * NexMind AI (fase 12). Chave da PLATAFORMA, nunca no navegador nem em log. Sem provedor ou sem
   * chave, as funcionalidades aparecem como "serviço não configurado". "fake" (simulador) só fora
   * de produção.
   */
  AI_TEXT_PROVIDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['anthropic', 'fake']).optional(),
  ),
  ANTHROPIC_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_RAPIDO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_PADRAO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_COMPLETO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_EMBEDDING_PROVIDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['google', 'fake']).optional(),
  ),
  GEMINI_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_EMBEDDING_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(600_000).default(120_000),
  /**
   * Distância de cosseno máxima na busca por sentido (padrão 0,6). Calibre com o conjunto de
   * avaliação (`AI_EVAL=1`) depois de ligar o provedor de embeddings real.
   */
  AI_SEARCH_MAX_DISTANCE: z.coerce.number().min(0.05).max(2).default(0.6),
  /**
   * Painel NexMind (fase 14): exige segundo fator (claim `amr` com `otp`) da equipe. Padrão:
   * ligado em produção, desligado fora dela (o E2E de desenvolvimento entra sem OTP).
   */
  PLATFORM_MFA_REQUIRED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  /** Limite de requisições por membro da equipe por minuto nas rotas /v1/platform. */
  PLATFORM_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(300),
  /** Publica a documentação OpenAPI em /docs (padrão: ligada fora de produção). */
  API_DOCS_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuração inválida da API:\n${issues}`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production' && env.PORTAL_ENABLED && env.ANTIVIRUS_MODE === 'off') {
    throw new Error(
      'Configuração inválida da API:\n  - ANTIVIRUS_MODE: o Portal do Contratado (PORTAL_ENABLED=true) ' +
        'exige ANTIVIRUS_MODE=worker em produção, porque a contratada envia arquivos',
    );
  }
  return env;
}
