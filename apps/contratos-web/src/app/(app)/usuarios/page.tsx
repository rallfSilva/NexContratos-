import {
  Badge,
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { MEMBERSHIP_STATUS } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Usuários · NexContratos' };

interface UsersResponse {
  items: {
    membershipId: string;
    fullName: string;
    email: string;
    jobTitle: string | null;
    status: string;
    roles: { code: string; name: string; organization: string | null; unit: string | null }[];
  }[];
}

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ busca?: string; situacao?: string }>;
}) {
  const { busca = '', situacao = '' } = await searchParams;
  const query = new URLSearchParams();
  if (busca) query.set('search', busca);
  if (situacao) query.set('status', situacao);
  const result = await load(() => api<UsersResponse>(`/v1/users?${query}`));

  return (
    <>
      <PageHeader
        title="Usuários"
        description="Servidores com vínculo no órgão, seus perfis e o alcance de cada perfil."
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Buscar por nome ou e-mail" htmlFor="busca">
          <input id="busca" name="busca" defaultValue={busca} className={inputClass} />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(MEMBERSHIP_STATUS).map(([value, s]) => (
              <option key={value} value={value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum usuário encontrado"
              description="Ajuste a busca ou o filtro de situação."
            />
          ) : (
            <Table>
              <caption className="sr-only">Usuários do órgão</caption>
              <thead>
                <tr>
                  <Th>Nome</Th>
                  <Th>Perfis e alcance</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((u) => {
                  const status = MEMBERSHIP_STATUS[u.status] ?? {
                    label: u.status,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={u.membershipId}>
                      <Td>
                        <p className="font-medium text-slate-900">{u.fullName}</p>
                        <p className="text-xs text-slate-600">{u.email}</p>
                        {u.jobTitle ? <p className="text-xs text-slate-600">{u.jobTitle}</p> : null}
                      </Td>
                      <Td>
                        <ul className="space-y-1">
                          {u.roles.map((r, i) => (
                            <li key={`${r.code}-${i}`} className="text-sm">
                              <span className="font-medium">{r.name}</span>
                              <span className="text-slate-600">
                                {' · '}
                                {r.unit ?? r.organization ?? 'órgão inteiro'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </Td>
                      <Td>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
