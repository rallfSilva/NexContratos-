import { Card } from '@nexmind/ui';
import type { ApiError } from '@/lib/api';

/** Mensagem clara quando a API nega ou falha, sem expor detalhes internos. */
export function Problem({ error }: { error: ApiError }) {
  const denied = error.problem.status === 403;
  return (
    <Card className="border-amber-300 bg-amber-50 p-6" role="alert">
      <p className="font-semibold text-amber-900">
        {denied
          ? 'Você não tem permissão para ver esta tela.'
          : 'Não foi possível carregar esta tela.'}
      </p>
      <p className="mt-1 text-sm text-amber-900">
        {denied
          ? 'Peça a um administrador do órgão para incluir esta permissão no seu perfil.'
          : 'Tente novamente em instantes.'}
      </p>
      {error.problem.correlationId ? (
        <p className="mt-3 text-xs text-amber-900">
          Código para o suporte: {error.problem.correlationId}
        </p>
      ) : null}
    </Card>
  );
}
