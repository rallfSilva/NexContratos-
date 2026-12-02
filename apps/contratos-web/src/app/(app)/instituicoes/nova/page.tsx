import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { createOrganization } from '../actions';
import { OrganizationForm } from '../org-form';

export const metadata = { title: 'Nova entidade · NexContratos' };

export default function NewOrganizationPage() {
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Instituições', href: '/instituicoes' }, { label: 'Nova entidade' }]}
      />
      <PageHeader
        title="Nova entidade"
        description="Fundo, autarquia, fundação ou outra pessoa jurídica que contrata em nome próprio dentro do órgão."
      />
      <Card className="p-5">
        <OrganizationForm action={createOrganization} initial={{}} mode="create" />
      </Card>
    </>
  );
}
