import { Badge, Button, Card, CardHeader, Field } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import Link from 'next/link';
import { formatDate, TENANT_STATUS } from '@/lib/format';
import { can, type PlatformUser } from '@/lib/platform';
import { changeTenantStatus, updateTenant } from '../actions';

export interface TenantLifecycle {
  id: string;
  status: string;
  statusReason: string | null;
  statusChangedAt: string | null;
  billingCnpj: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contractedOn: string | null;
  usageStartedOn: string | null;
  endedOn: string | null;
  implementationOwner: { id: string; fullName: string | null } | null;
  notes: string | null;
  bootstrappedAt: string | null;
  onboarding: {
    membersActive: number;
    membersInvited: number;
    adminsActive: number;
    adminsInvited: number;
    organizations: number;
    contracts: number;
  };
  subscriptions: unknown[];
}

const TRANSITIONS: Record<string, string[]> = {
  implementation: ['trial', 'active', 'terminated'],
  trial: ['active', 'suspended', 'terminated'],
  active: ['suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: [],
};

/** Situação, implantação e dados comerciais do cliente. */
export function TenantLifecycleCards({ t, user }: { t: TenantLifecycle; user: PlatformUser }) {
  const manage = can(user, 'platform:tenants:manage');
  const suspend = can(user, 'platform:tenants:suspend');
  const next = (TRANSITIONS[t.status] ?? []).filter((s) =>
    s === 'suspended' || s === 'terminated' ? suspend : manage,
  );
  const checklist = [
    { label: 'Estrutura inicial do órgão criada', done: Boolean(t.bootstrappedAt) },
    { label: 'Assinatura registrada', done: t.subscriptions.length > 0 },
    {
      label: 'Administrador do órgão convidado',
      done: t.onboarding.adminsInvited + t.onboarding.adminsActive > 0,
    },
    { label: 'Administrador aceitou o convite', done: t.onboarding.adminsActive > 0 },
    { label: 'Primeiro contrato cadastrado', done: t.onboarding.contracts > 0 },
    { label: 'Cliente liberado para uso', done: ['trial', 'active'].includes(t.status) },
  ];
  return (
    <div className="mb-6 grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Implantação"
          description="Calculada pelo estado do órgão: nenhuma etapa é marcada à mão."
        />
        <ul className="space-y-2 p-5 text-sm" aria-label="Etapas da implantação">
          {checklist.map((c) => (
            <li key={c.label} className="flex items-center gap-2">
              <Badge tone={c.done ? 'ok' : 'neutral'}>{c.done ? 'Feito' : 'Pendente'}</Badge>
              {c.label}
            </li>
          ))}
        </ul>
        <p className="px-5 pb-5 text-xs text-fg-muted">
          {t.onboarding.membersActive} usuário(s) ativo(s), {t.onboarding.membersInvited} convite(s)
          pendente(s), {t.onboarding.organizations} entidade(s).
        </p>
      </Card>

      <Card>
        <CardHeader title="Situação" />
        <div className="space-y-4 p-5 text-sm">
          <p>
            <Badge tone={TENANT_STATUS[t.status]?.tone ?? 'neutral'}>
              {TENANT_STATUS[t.status]?.label ?? t.status}
            </Badge>{' '}
            {t.statusChangedAt ? `desde ${formatDate(t.statusChangedAt.slice(0, 10))}` : null}
          </p>
          {t.statusReason ? <p className="text-fg-muted">Motivo: {t.statusReason}</p> : null}
          {t.status === 'suspended' ? (
            <p className="text-fg-muted">
              Os usuários do órgão entram e consultam tudo, mas não conseguem gravar. Nada foi
              apagado.
            </p>
          ) : null}
          {next.length > 0 ? (
            <form action={changeTenantStatus} className="space-y-2">
              <input type="hidden" name="id" value={t.id} />
              <Field label="Nova situação" htmlFor="status">
                <Select id="status" name="status">
                  {next.map((s) => (
                    <option key={s} value={s}>
                      {TENANT_STATUS[s]?.label ?? s}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Motivo" htmlFor="status-reason">
                <Input id="status-reason" name="reason" required minLength={10} />
              </Field>
              <Button type="submit" variant="secondary">
                Mudar situação
              </Button>
            </form>
          ) : null}
          <Link href={`/auditoria?cliente=${t.id}`} className="block text-heading underline">
            Histórico de alterações da equipe NexMind
          </Link>
        </div>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader title="Contato e contratação" />
        <form action={updateTenant} className="grid gap-4 p-5 text-sm md:grid-cols-3">
          <input type="hidden" name="id" value={t.id} />
          <Field label="Responsável no órgão" htmlFor="contactName">
            <Input
              id="contactName"
              name="contactName"
              defaultValue={t.contactName ?? ''}
              disabled={!manage}
            />
          </Field>
          <Field label="E-mail" htmlFor="contactEmail">
            <Input
              id="contactEmail"
              name="contactEmail"
              type="email"
              defaultValue={t.contactEmail ?? ''}
              disabled={!manage}
            />
          </Field>
          <Field label="Telefone" htmlFor="contactPhone">
            <Input
              id="contactPhone"
              name="contactPhone"
              defaultValue={t.contactPhone ?? ''}
              disabled={!manage}
            />
          </Field>
          <Field label="Contratação" htmlFor="contractedOn">
            <Input
              id="contractedOn"
              name="contractedOn"
              type="date"
              defaultValue={t.contractedOn ?? ''}
              disabled={!manage}
            />
          </Field>
          <Field label="Início do uso" htmlFor="usageStartedOn">
            <Input
              id="usageStartedOn"
              name="usageStartedOn"
              type="date"
              defaultValue={t.usageStartedOn ?? ''}
              disabled={!manage}
            />
          </Field>
          <Field label="Encerramento" htmlFor="endedOn">
            <Input id="endedOn" value={t.endedOn ? formatDate(t.endedOn) : '—'} disabled readOnly />
          </Field>
          <div className="md:col-span-3">
            <Field label="Observações" htmlFor="notes">
              <Textarea id="notes" name="notes" defaultValue={t.notes ?? ''} disabled={!manage} />
            </Field>
          </div>
          {manage ? (
            <>
              <div className="md:col-span-2">
                <Field label="Motivo da alteração" htmlFor="reason">
                  <Input id="reason" name="reason" required minLength={10} />
                </Field>
              </div>
              <div className="flex items-end">
                <Button type="submit" variant="secondary">
                  Salvar
                </Button>
              </div>
            </>
          ) : null}
        </form>
      </Card>
    </div>
  );
}
