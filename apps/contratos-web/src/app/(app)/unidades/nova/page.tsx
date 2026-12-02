import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { load } from '@/lib/load';
import { createUnit } from '../actions';
import { unitFormOptions } from '../form-options';
import { UnitForm } from '../unit-form';

export const metadata = { title: 'Nova unidade · NexContratos' };

export default async function NewUnitPage({
  searchParams,
}: {
  searchParams: Promise<{ entidade?: string; superior?: string }>;
}) {
  const { entidade, superior } = await searchParams;
  const options = await load(unitFormOptions);
  if (options.error) return <Problem error={options.error} />;
  const parent = options.data.units.find((u) => u.id === superior);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Estrutura organizacional', href: '/unidades' },
          { label: 'Nova unidade' },
        ]}
      />
      <PageHeader title="Nova unidade" />
      <Card className="p-5">
        <UnitForm
          action={createUnit}
          mode="create"
          initial={{
            organizationId: parent?.organizationId ?? entidade ?? '',
            parentId: parent?.id ?? null,
          }}
          {...options.data}
        />
      </Card>
    </>
  );
}
