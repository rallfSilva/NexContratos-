import { Button, Card, CardHeader, Field, PageHeader } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { api } from '@/lib/api';
import { SPHERE } from '@/lib/format';
import { createTenant } from '../actions';

export const metadata = { title: 'Novo cliente · Painel NexMind' };

const KINDS: Record<string, string> = {
  administracao_direta: 'Administração direta (prefeitura, secretaria)',
  camara: 'Câmara municipal ou assembleia',
  autarquia: 'Autarquia',
  fundacao: 'Fundação pública',
  fundo: 'Fundo',
  estatal: 'Empresa pública ou sociedade de economia mista',
  consorcio: 'Consórcio público',
};

/**
 * Cadastro de cliente: cria o órgão com a entidade principal, perfis e catálogos padrão, a
 * assinatura do plano e o convite do administrador inicial. O cliente nasce em implantação.
 */
export default async function NewTenantPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string }>;
}) {
  const [sp, plans] = await Promise.all([
    searchParams,
    api<{ items: { code: string; name: string; isActive: boolean }[] }>('/v1/platform/plans'),
  ]);
  return (
    <>
      <PageHeader
        title="Novo cliente"
        description="O cliente nasce em implantação. O administrador do órgão recebe o convite por e-mail."
        action={
          <Link
            href="/clientes"
            className="text-sm text-heading underline-offset-2 hover:underline"
          >
            ← Clientes
          </Link>
        }
      />
      <Flash erro={sp.erro} messages={{}} />
      <form action={createTenant} className="space-y-6">
        <Card>
          <CardHeader title="Cliente" />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Nome do cliente" htmlFor="name">
              <Input id="name" name="name" required minLength={3} />
            </Field>
            <Field
              label="Endereço (identificador)"
              htmlFor="slug"
              hint="Letras minúsculas, números e hífen. Ex.: prefeitura-boa-vista"
            >
              <Input id="slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
            </Field>
            <Field label="Esfera" htmlFor="sphere">
              <Select id="sphere" name="sphere" defaultValue="municipal">
                {Object.entries(SPHERE).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Plano" htmlFor="planCode">
              <Select id="planCode" name="planCode" required>
                {plans.items
                  .filter((p) => p.isActive)
                  .map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Entidade principal" description="CNPJ que contrata o NexContratos." />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Razão social" htmlFor="legalName">
              <Input id="legalName" name="legalName" required minLength={3} />
            </Field>
            <Field label="Nome usual (opcional)" htmlFor="orgName">
              <Input id="orgName" name="orgName" />
            </Field>
            <Field label="CNPJ" htmlFor="cnpj">
              <Input id="cnpj" name="cnpj" required inputMode="numeric" />
            </Field>
            <Field label="Tipo" htmlFor="kind">
              <Select id="kind" name="kind" defaultValue="administracao_direta">
                {Object.entries(KINDS).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Município" htmlFor="city">
              <Input id="city" name="city" />
            </Field>
            <Field label="UF" htmlFor="uf">
              <Input id="uf" name="uf" maxLength={2} />
            </Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Administrador inicial do órgão" />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Nome completo" htmlFor="adminName">
              <Input id="adminName" name="adminName" required minLength={3} />
            </Field>
            <Field label="E-mail institucional" htmlFor="adminEmail">
              <Input id="adminEmail" name="adminEmail" type="email" required />
            </Field>
          </div>
        </Card>
        <Card>
          <CardHeader title="Contato e contratação" />
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <Field label="Responsável no órgão" htmlFor="contactName">
              <Input id="contactName" name="contactName" />
            </Field>
            <Field label="E-mail de contato" htmlFor="contactEmail">
              <Input id="contactEmail" name="contactEmail" type="email" />
            </Field>
            <Field label="Telefone" htmlFor="contactPhone">
              <Input id="contactPhone" name="contactPhone" />
            </Field>
            <Field label="Data da contratação" htmlFor="contractedOn">
              <Input id="contractedOn" name="contractedOn" type="date" />
            </Field>
            <div className="md:col-span-2">
              <Field label="Observações" htmlFor="notes">
                <Textarea id="notes" name="notes" />
              </Field>
            </div>
          </div>
        </Card>
        <Button type="submit">Cadastrar cliente</Button>
      </form>
    </>
  );
}
