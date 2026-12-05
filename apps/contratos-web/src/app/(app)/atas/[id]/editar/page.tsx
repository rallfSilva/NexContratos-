import type { PriceRegistrationDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { notFound } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { updateRegistration } from '../../actions';
import { registrationFormOptions } from '../../form-options';
import { RegistrationForm } from '../../registration-form';

export const metadata = { title: 'Editar ata · NexContratos' };

export default async function EditRegistrationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [result, options] = await Promise.all([
    load(() => api<PriceRegistrationDetail>(`/v1/price-registrations/${encodeURIComponent(id)}`)),
    load(registrationFormOptions),
  ]);
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  if (options.error) return <Problem error={options.error} />;
  const pr = result.data;
  if (!pr.permissions.update) return <Denied />;
  return (
    <>
      <PageHeader title={`Editar a ata ${pr.number}`} description={pr.object} />
      <Card className="p-5">
        <RegistrationForm
          action={updateRegistration}
          initial={{
            ...Object.fromEntries(
              Object.entries(pr).filter(([, v]) => v === null || typeof v !== 'object'),
            ),
            organizationId: pr.organization.id,
            managerAgencyId: pr.managerAgency?.id ?? null,
          }}
          {...options.data}
        />
      </Card>
    </>
  );
}
