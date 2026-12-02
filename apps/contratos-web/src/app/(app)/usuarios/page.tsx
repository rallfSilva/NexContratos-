import type { OrgUnit, Page, RoleSummary, UserSummary } from '@nexmind/contracts';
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
import { Pagination } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { SortHeader } from '@/components/sort-header';
import { api } from '@/lib/api';
import { listHref } from '@/lib/form-data';
import { MEMBERSHIP_STATUS } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Usuários · NexContratos' };

const PAGE_SIZE = 25;
const SORTS = ['name', 'email', 'status', 'unit'];

type Params = {
  busca?: string;
  situacao?: string;
  perfil?: string;
  unidade?: string;
  ordem?: string;
  direcao?: string;
  pagina?: string;
};

export default async function UsersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { busca = '', situacao = '', perfil = '', unidade = '' } = params;
  const sort = SORTS.includes(params.ordem ?? '') ? params.ordem! : 'name';
  const dir = params.direcao === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number.parseInt(params.pagina ?? '1', 10) || 1);

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), sort, dir });
  if (busca) qs.set('search', busca);
  if (situacao in MEMBERSHIP_STATUS) qs.set('status', situacao);
  if (/^[0-9a-f-]{36}$/.test(perfil)) qs.set('roleId', perfil);
  if (/^[0-9a-f-]{36}$/.test(unidade)) qs.set('unitId', unidade);

  const [me, result, roles, units] = await Promise.all([
    getMe(),
    load(() => api<Page<UserSummary>>(`/v1/users?${qs}`)),
    load(() => api<{ items: RoleSummary[] }>('/v1/roles')),
    load(() => api<{ items: OrgUnit[] }>('/v1/org-units')),
  ]);
  const keep = { busca, situacao, perfil, unidade, ordem: sort, direcao: dir };
  const hrefFor = (p: number) => listHref('/usuarios', keep, { pagina: String(p) });
  const sortHref = (s: string, d: 'asc' | 'desc') =>
    listHref('/usuarios', keep, { ordem: s, direcao: d, pagina: undefined });
  const filtered = Boolean(busca || situacao || perfil || unidade);

  return (
    <>
      <PageHeader
        title="Usuários"
        description="Servidores com vínculo no órgão, sua lotação e os perfis que exercem."
        action={
          can(me, 'core:user:invite') && can(me, 'core:role:assign') ? (
            <Link href="/usuarios/convidar" className={buttonClass('primary')}>
              Convidar usuário
            </Link>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <input type="hidden" name="ordem" value={sort} />
        <input type="hidden" name="direcao" value={dir} />
        <Field label="Nome, e-mail ou matrícula" htmlFor="busca">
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
        {roles.data ? (
          <Field label="Perfil" htmlFor="perfil">
            <select id="perfil" name="perfil" defaultValue={perfil} className={inputClass}>
              <option value="">Todos</option>
              {roles.data.items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {units.data ? (
          <Field label="Lotação" htmlFor="unidade">
            <select id="unidade" name="unidade" defaultValue={unidade} className={inputClass}>
              <option value="">Todas</option>
              {units.data.items.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.acronym ? `${u.acronym} · ${u.name}` : u.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
        {filtered ? (
          <Link href="/usuarios" className={buttonClass('ghost')}>
            Limpar
          </Link>
        ) : null}
      </form>

      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState
              title="Nenhum usuário encontrado"
              description={filtered ? 'Ajuste a busca ou os filtros.' : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <caption className="sr-only">Usuários do órgão</caption>
                  <thead>
                    <tr>
                      <SortHeader
                        label="Nome"
                        column="name"
                        sort={sort}
                        dir={dir}
                        hrefFor={sortHref}
                      />
                      <SortHeader
                        label="Lotação"
                        column="unit"
                        sort={sort}
                        dir={dir}
                        hrefFor={sortHref}
                      />
                      <Th>Perfis e alcance</Th>
                      <SortHeader
                        label="Situação"
                        column="status"
                        sort={sort}
                        dir={dir}
                        hrefFor={sortHref}
                      />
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
                            <Link
                              href={`/usuarios/${u.membershipId}`}
                              className="font-medium text-heading underline-offset-2 hover:underline"
                            >
                              {u.fullName}
                            </Link>
                            <p className="text-xs text-fg-muted">{u.email}</p>
                            {u.jobTitle ? (
                              <p className="text-xs text-fg-muted">{u.jobTitle}</p>
                            ) : null}
                          </Td>
                          <Td className="text-sm">
                            {u.unit ?? <span className="text-fg-muted">—</span>}
                          </Td>
                          <Td>
                            {u.roles.length === 0 ? (
                              <span className="text-sm text-fg-muted">Sem perfil</span>
                            ) : (
                              <ul className="space-y-1">
                                {u.roles.map((r, i) => (
                                  <li key={`${r.code}-${i}`} className="text-sm">
                                    <span className="font-medium">{r.name}</span>
                                    <span className="text-fg-muted">
                                      {' · '}
                                      {r.unit ?? r.organization ?? 'órgão inteiro'}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </Td>
                          <Td>
                            <Badge tone={status.tone}>{status.label}</Badge>
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-fg-muted">
                  {result.data.total} usuário{result.data.total === 1 ? '' : 's'}
                </p>
                <Pagination
                  page={page}
                  pageCount={Math.ceil(result.data.total / PAGE_SIZE)}
                  hrefFor={hrefFor}
                />
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
