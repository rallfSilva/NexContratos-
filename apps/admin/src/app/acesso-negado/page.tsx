import { Button, Card } from '@nexmind/ui';

export const metadata = { title: 'Acesso negado · Painel NexMind' };

export default async function ForbiddenPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string }>;
}) {
  const { motivo } = await searchParams;
  if (motivo === 'mfa') {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
        <Card className="space-y-4 p-6" role="alert">
          <h1 className="text-xl font-semibold text-heading">
            Verificação em duas etapas obrigatória
          </h1>
          <p className="text-sm text-fg-muted">
            A equipe NexMind entra no painel com senha e código do aplicativo autenticador. Saia e
            entre de novo para configurar o segundo fator.
          </p>
          <form action="/logout" method="post">
            <Button type="submit" variant="secondary">
              Sair
            </Button>
          </form>
        </Card>
      </main>
    );
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
      <Card className="space-y-4 p-6" role="alert">
        <h1 className="text-xl font-semibold text-heading">
          Esta conta não faz parte da equipe NexMind
        </h1>
        <p className="text-sm text-fg-muted">
          O Painel NexMind é restrito à equipe da plataforma. Se você deveria ter acesso, peça a um
          superadministrador.
        </p>
        <form action="/logout" method="post">
          <Button type="submit" variant="secondary">
            Sair
          </Button>
        </form>
      </Card>
    </main>
  );
}
