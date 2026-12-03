import type { INestApplication } from '@nestjs/common';
import { ApiBody, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * Corpo da requisição documentado a partir do schema Zod de `@nexmind/contracts`, a mesma fonte
 * usada na validação (ARCHITECTURE.md, D6).
 */
export const ZodBody = (schema: z.ZodType) =>
  ApiBody({
    schema: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<
      string,
      unknown
    >,
  });

/** Publica a documentação OpenAPI em /docs (JSON em /docs-json e /openapi.json). */
export function setupOpenApi(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('NexMind API')
    .setDescription(
      'API do NexMind Core e do NexContratos. Autenticação por token OIDC (Keycloak); o órgão ' +
        'é escolhido pelo cabeçalho X-Tenant entre os vínculos ativos do próprio usuário. Erros ' +
        'seguem a RFC 7807 (application/problem+json).',
    )
    .setVersion('1')
    .addBearerAuth()
    .addGlobalParameters({
      name: 'X-Tenant',
      in: 'header',
      required: false,
      description: 'Slug do órgão, quando o usuário tem vínculo com mais de um.',
      schema: { type: 'string' },
    })
    .build();
  const document = SwaggerModule.createDocument(app, config);
  document.security = [{ bearer: [] }];
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'docs-json' });
  // Caminho usual de ferramentas que importam a especificação (geradores de cliente, Postman).
  app
    .getHttpAdapter()
    .get('/openapi.json', (_req: unknown, res: { json: (body: unknown) => void }) =>
      res.json(document),
    );
}
