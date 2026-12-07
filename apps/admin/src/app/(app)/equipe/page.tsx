import { Badge, Button, Card, CardHeader, Field, PageHeader } from '@nexmind/ui';
import { Input, Select } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { api } from '@/lib/api';
import { getPlatformUser, ROLE_LABEL, type PlatformRole } from '@/lib/platform';
import { changeRole, inviteMember, setActive } from './actions';

export const metadata = { title: 'Equipe NexMind · Painel NexMind' };

interface Team {
  items: {
    id: string;
    email: string;
    fullName: string;
    role: PlatformRole;
    isActive: boolean;
    deactivatedAt: string | null;
  }[];
  roles: { code: PlatformRole; label: string; permissions: string[] }[];
}

const FLASH: Record<string, string> = {
  convidado: 'Convite enviado. A pessoa define a senha e o segundo fator no primeiro acesso.',
  papel: 'Papel alterado.',
  desativado: 'Acesso desativado.',
  reativado: 'Acesso reativado.',
};

/** Equipe NexMind: quem entra no painel e com qual papel. Toda mudança exige motivo. */
export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, me, team] = await Promise.all([
    searchParams,
    getPlatformUser(),
    api<Team>('/v1/platform/team'),
  ]);
  return (
    <>
      <PageHeader
        title="Equipe NexMind"
        description="Quem acessa o painel e com qual papel. Todos entram com verificação em duas etapas."
      />
      <Flash ok={sp.ok} erro={sp.erro} messages={FLASH} />
      <div className="space-y-6">
        <Card>
          <CardHeader title="Membros" />
          <ul className="divide-y divide-line" aria-label="Membros da equipe">
            {team.items.map((m) => (
              <li key={m.id} className="space-y-3 p-5" data-testid="team-member">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{m.fullName}</p>
                    <p className="text-sm text-fg-muted">{m.email}</p>
                  </div>
                  <div className="flex gap-2">
                    <Badge tone="info">{ROLE_LABEL[m.role]}</Badge>
                    {m.isActive ? null : <Badge tone="neutral">Desativado</Badge>}
                  </div>
                </div>
                {m.id === me.id ? null : (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-fg-muted">Alterar</summary>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      <form action={changeRole} className="space-y-2">
                        <input type="hidden" name="id" value={m.id} />
                        <Field label="Novo papel" htmlFor={`role-${m.id}`}>
                          <Select id={`role-${m.id}`} name="role" defaultValue={m.role}>
                            {team.roles.map((r) => (
                              <option key={r.code} value={r.code}>
                                {r.label}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Motivo" htmlFor={`role-reason-${m.id}`}>
                          <Input id={`role-reason-${m.id}`} name="reason" required minLength={10} />
                        </Field>
                        <Button type="submit" variant="secondary">
                          Mudar papel
                        </Button>
                      </form>
                      <form action={setActive} className="space-y-2">
                        <input type="hidden" name="id" value={m.id} />
                        <input type="hidden" name="active" value={m.isActive ? 'false' : 'true'} />
                        <Field label="Motivo" htmlFor={`active-reason-${m.id}`}>
                          <Input
                            id={`active-reason-${m.id}`}
                            name="reason"
                            required
                            minLength={10}
                          />
                        </Field>
                        <Button type="submit" variant={m.isActive ? 'danger' : 'secondary'}>
                          {m.isActive ? 'Desativar acesso' : 'Reativar acesso'}
                        </Button>
                      </form>
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader
            title="Convidar"
            description="A conta é criada no provedor de identidade sem senha; a pessoa recebe o e-mail de ativação."
          />
          <form action={inviteMember} className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Nome completo" htmlFor="fullName">
              <Input id="fullName" name="fullName" required minLength={3} />
            </Field>
            <Field label="E-mail" htmlFor="email">
              <Input id="email" name="email" type="email" required />
            </Field>
            <Field label="Papel" htmlFor="role">
              <Select id="role" name="role" defaultValue="platform_support">
                {team.roles.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Motivo" htmlFor="reason">
              <Input id="reason" name="reason" required minLength={10} />
            </Field>
            <div className="md:col-span-2">
              <Button type="submit">Convidar</Button>
            </div>
          </form>
        </Card>

        <Card>
          <CardHeader title="O que cada papel pode" />
          <dl className="grid gap-4 p-5 text-sm md:grid-cols-2">
            {team.roles.map((r) => (
              <div key={r.code}>
                <dt className="font-medium">{r.label}</dt>
                <dd className="text-fg-muted">{r.permissions.join(', ')}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
