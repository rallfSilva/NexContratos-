import { Button, Card, CardHeader, Field, PageHeader } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { api } from '@/lib/api';
import { setMaintenance } from './actions';

export const metadata = { title: 'Configurações · Painel NexMind' };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, { maintenanceNotice: n }] = await Promise.all([
    searchParams,
    api<{ maintenanceNotice: { message: string; level: string; updatedAt: string } | null }>(
      '/v1/platform/settings',
    ),
  ]);
  return (
    <>
      <PageHeader
        title="Configurações da plataforma"
        description="Segredos, e-mail e marca continuam nas variáveis de ambiente do servidor."
      />
      <Flash ok={sp.ok} erro={sp.erro} messages={{ salvo: 'Aviso de manutenção atualizado.' }} />
      <Card>
        <CardHeader
          title="Aviso de manutenção"
          description="Aparece no topo do NexContratos para todos os órgãos até ser retirado."
        />
        <form action={setMaintenance} className="grid gap-4 p-5 text-sm md:grid-cols-3">
          <div className="md:col-span-3">
            <Field label="Mensagem" htmlFor="message">
              <Textarea
                id="message"
                name="message"
                rows={2}
                maxLength={500}
                defaultValue={n?.message ?? ''}
              />
            </Field>
          </div>
          <Field label="Destaque" htmlFor="level">
            <Select id="level" name="level" defaultValue={n?.level ?? 'info'}>
              <option value="info">Informativo</option>
              <option value="warn">Atenção</option>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Motivo" htmlFor="reason">
              <Input id="reason" name="reason" required minLength={10} />
            </Field>
          </div>
          <div className="flex gap-2 md:col-span-3">
            <Button type="submit">Publicar aviso</Button>
            {n ? (
              <Button type="submit" name="clear" value="1" variant="secondary">
                Retirar aviso
              </Button>
            ) : null}
          </div>
        </form>
      </Card>
    </>
  );
}
