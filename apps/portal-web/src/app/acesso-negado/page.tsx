import { Button, Card } from '@nexmind/ui';

export const metadata = { title: 'Acesso negado · Portal do Contratado' };

const REASONS: Record<string, { title: string; text: string }> = {
  mfa: {
    title: 'Verificação em duas etapas obrigatória',
    text: 'O portal exige senha e código do aplicativo autenticador. Saia e entre de novo para configurar o segundo fator.',
  },
  'sem-conta': {
    title: 'Esta conta não tem acesso ao portal',
    text: 'O acesso ao Portal do Contratado é por convite do órgão. Se você representa a contratada, peça ao gestor do contrato para enviar o convite ao seu e-mail.',
  },
  suspensa: {
    title: 'Acesso suspenso',
    text: 'O órgão suspendeu o acesso desta conta ao portal. Procure o gestor do contrato para saber o motivo.',
  },
  desligado: {
    title: 'Portal indisponível',
    text: 'O Portal do Contratado não está ativo para este órgão no momento.',
  },
  servidor: {
    title: 'Esta área é só da contratada',
    text: 'Servidores do órgão usam o NexContratos. Saia e entre pelo endereço do NexContratos.',
  },
};

export default async function ForbiddenPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string }>;
}) {
  const { motivo } = await searchParams;
  const reason = REASONS[motivo ?? ''] ?? REASONS['sem-conta']!;
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
      <Card className="space-y-4 p-6" role="alert">
        <h1 className="text-xl font-semibold text-heading">{reason.title}</h1>
        <p className="text-sm text-fg-muted">{reason.text}</p>
        <form action="/logout" method="post">
          <Button type="submit" variant="secondary">
            Sair
          </Button>
        </form>
      </Card>
    </main>
  );
}
