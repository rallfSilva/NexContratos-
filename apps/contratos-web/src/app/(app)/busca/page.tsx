import type { SearchResult } from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { GlobalSearch } from '@/components/global-search';

export const metadata = { title: 'Busca · NexContratos' };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const q = ((await searchParams).q ?? '').trim();

  if (q.length < 2) {
    return (
      <>
        <div className="mb-4 md:hidden">
          <GlobalSearch id="busca-pagina" shortcut={false} defaultValue={q} />
        </div>
        <PageHeader
          title="Busca"
          description="Digite pelo menos 2 caracteres no campo de busca do cabeçalho."
        />
        <Card>
          <EmptyState
            title="Nada pesquisado ainda"
            description="Use Ctrl+K para ir direto à busca."
          />
        </Card>
      </>
    );
  }

  const result = await load(() =>
    api<SearchResult>(`/v1/search?${new URLSearchParams({ q, limit: '10' })}`),
  );
  if (result.error) return <Problem error={result.error} />;
  const { groups, unavailable } = result.data;
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <div className="mb-4 md:hidden">
        <GlobalSearch id="busca-pagina" shortcut={false} defaultValue={q} />
      </div>
      <PageHeader
        title={`Resultados para “${q}”`}
        description={
          total === 0
            ? 'Nenhum resultado nos tipos que o seu perfil pode consultar.'
            : `${total} resultado${total === 1 ? '' : 's'} no seu órgão, conforme o seu perfil.`
        }
      />
      <div className="space-y-6">
        {groups.map((g) => (
          <Card key={g.type}>
            <CardHeader title={g.label} action={<Badge tone="neutral">{g.items.length}</Badge>} />
            {g.items.length === 0 ? (
              <EmptyState title={`Nenhum resultado em ${g.label.toLowerCase()}`} />
            ) : (
              <ul className="divide-y divide-line" aria-label={`Resultados em ${g.label}`}>
                {g.items.map((i) => (
                  <li key={i.id}>
                    <Link href={i.href} className="block px-5 py-3 hover:bg-hover/40">
                      <span className="font-medium text-heading">{i.title}</span>
                      {i.subtitle ? (
                        <span className="block text-sm text-fg-muted">{i.subtitle}</span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
        {unavailable.length > 0 ? (
          <p className="text-sm text-fg-muted">
            Ainda não pesquisáveis (módulos em desenvolvimento):{' '}
            {unavailable.map((u) => u.label).join(', ')}.
          </p>
        ) : null}
      </div>
    </>
  );
}
