import { Card, PageHeader } from '@nexmind/ui';
import { Denied, Problem } from '@/components/problem';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createContract } from '../actions';
import { ContractForm } from '../contract-form';
import { contractFormOptions } from '../form-data';

export const metadata = { title: 'Novo contrato · NexContratos' };

export default async function NewContractPage() {
  const me = await getMe();
  if (!can(me, 'contracts:contract:create')) return <Denied />;
  const options = await load(contractFormOptions);
  if (options.error) return <Problem error={options.error} />;
  return (
    <>
      <PageHeader
        title="Novo contrato"
        description="O contrato nasce como rascunho e passa a vigente com a aprovação da autoridade competente."
      />
      <Card className="p-5">
        <ContractForm action={createContract} initial={{}} {...options.data} />
      </Card>
    </>
  );
}
