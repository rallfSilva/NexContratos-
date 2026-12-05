import { Card, PageHeader } from '@nexmind/ui';
import { Denied, Problem } from '@/components/problem';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createRegistration } from '../actions';
import { registrationFormOptions } from '../form-options';
import { RegistrationForm } from '../registration-form';

export const metadata = { title: 'Nova ata de registro de preços · NexContratos' };

export default async function NewRegistrationPage() {
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:create')) return <Denied />;
  const options = await load(registrationFormOptions);
  if (options.error) return <Problem error={options.error} />;
  return (
    <>
      <PageHeader
        title="Nova ata de registro de preços"
        description="A ata nasce como rascunho. Depois entram participantes, fornecedores e itens, e ela é posta em vigor."
      />
      <Card className="p-5">
        <RegistrationForm action={createRegistration} initial={{}} {...options.data} />
      </Card>
    </>
  );
}
