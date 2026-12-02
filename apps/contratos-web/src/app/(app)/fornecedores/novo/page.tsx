import { Card, PageHeader } from '@nexmind/ui';
import { Denied } from '@/components/problem';
import { can, getMe } from '@/lib/me';
import { createSupplier } from '../actions';
import { SupplierForm } from '../supplier-form';

export const metadata = { title: 'Novo fornecedor · NexContratos' };

export default async function NewSupplierPage() {
  const me = await getMe();
  if (!can(me, 'contracts:supplier:create')) {
    return <Denied />;
  }
  return (
    <>
      <PageHeader
        title="Novo fornecedor"
        description="CNPJ ou CPF com dígito verificador válido."
      />
      <Card className="p-5">
        <SupplierForm action={createSupplier} initial={{}} mode="create" />
      </Card>
    </>
  );
}
