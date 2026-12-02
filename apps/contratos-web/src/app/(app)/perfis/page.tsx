import { Badge, Card, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';

export const metadata = { title: 'Perfis de acesso · NexContratos' };

export default async function RolesPage() {
  const result = await load(() =>
    api<{ items: { code: string; name: string; isSystem: boolean; permissionCount: number }[] }>(
      '/v1/roles',
    ),
  );
  if (result.error) return <Problem error={result.error} />;

  return (
    <>
      <PageHeader
        title="Perfis de acesso"
        description="Cada perfil reúne permissões. O alcance (órgão inteiro, entidade ou unidade) é definido ao atribuir o perfil ao usuário."
      />
      <Card>
        <Table>
          <caption className="sr-only">Perfis do órgão</caption>
          <thead>
            <tr>
              <Th>Perfil</Th>
              <Th>Código</Th>
              <Th className="text-right">Permissões</Th>
              <Th>Tipo</Th>
            </tr>
          </thead>
          <tbody>
            {result.data.items.map((r) => (
              <tr key={r.code}>
                <Td className="font-medium">{r.name}</Td>
                <Td className="font-mono text-xs text-slate-600">{r.code}</Td>
                <Td className="text-right tabular-nums">{r.permissionCount}</Td>
                <Td>
                  <Badge tone={r.isSystem ? 'info' : 'neutral'}>
                    {r.isSystem ? 'Padrão do sistema' : 'Do órgão'}
                  </Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
