import type { Permission } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { createRole } from '../actions';
import { RoleForm } from '../role-form';

export const metadata = { title: 'Novo perfil · NexContratos' };

export default async function NewRolePage() {
  const catalog = await load(() => api<{ items: Permission[] }>('/v1/roles/permissions'));
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Perfis e permissões', href: '/perfis' }, { label: 'Novo perfil' }]}
      />
      <PageHeader
        title="Novo perfil"
        description="Monte um perfil próprio do órgão, como um apoio administrativo com leitura de contratos."
      />
      {catalog.error ? (
        <Problem error={catalog.error} />
      ) : (
        <Card className="p-5">
          <RoleForm action={createRole} catalog={catalog.data.items} initial={{}} />
        </Card>
      )}
    </>
  );
}
