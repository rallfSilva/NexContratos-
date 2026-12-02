import { Card } from '@nexmind/ui';
import type { ApiError } from '@/lib/api';

/** Mensagem clara quando a API nega ou falha, sem expor detalhes internos. */
export function Problem({ error }: { error: ApiError }) {
  const denied = error.problem.status === 403;
  return (
    <Card className="border-warn-line bg-warn-soft p-6" role="alert">
      <p className="font-semibold text-warn-fg">
        {denied
          ? 'Você não tem permissão para ver esta tela.'
          : 'Não foi possível carregar esta tela.'}
      </p>
      <p className="mt-1 text-sm text-warn-fg">
        {denied
          ? 'Peça a um administrador do órgão para incluir esta permissão no seu perfil.'
          : 'Tente novamente em instantes.'}
      </p>
      {error.problem.correlationId ? (
        <p className="mt-3 text-xs text-warn-fg">
          Código para o suporte: {error.problem.correlationId}
        </p>
      ) : null}
    </Card>
  );
}

/** Tela que o perfil não pode usar (o servidor recusaria a ação de qualquer forma). */
export function Denied() {
  return (
    <Card className="border-warn-line bg-warn-soft p-6" role="alert">
      <p className="font-semibold text-warn-fg">Você não tem permissão para ver esta tela.</p>
      <p className="mt-1 text-sm text-warn-fg">
        Peça a um administrador do órgão para incluir esta permissão no seu perfil.
      </p>
    </Card>
  );
}
