import { Button, Card } from '@nexmind/ui';

export const metadata = { title: 'Acesso negado · Painel NexMind' };

export default function ForbiddenPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
      <Card className="space-y-4 p-6" role="alert">
        <h1 className="text-xl font-semibold text-brand-deep">
          Esta conta não faz parte da equipe NexMind
        </h1>
        <p className="text-sm text-slate-700">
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
