import { Card, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Problem } from '@/components/problem';
import { load } from '@/lib/load';
import { inviteUser } from '../actions';
import { InviteForm } from '../invite-form';
import { accessOptions } from '../options';

export const metadata = { title: 'Convidar usuário · NexContratos' };

export default async function InvitePage() {
  const options = await load(accessOptions);
  return (
    <>
      <Breadcrumb items={[{ label: 'Usuários', href: '/usuarios' }, { label: 'Convidar' }]} />
      <PageHeader
        title="Convidar usuário"
        description="A pessoa recebe um e-mail para confirmar o endereço e criar a senha. O acesso só começa depois disso."
      />
      {options.error ? (
        <Problem error={options.error} />
      ) : (
        <Card className="p-5">
          <InviteForm action={inviteUser} options={options.data} />
        </Card>
      )}
    </>
  );
}
