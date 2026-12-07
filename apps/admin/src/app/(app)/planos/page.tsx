import { Badge, Button, Card, CardHeader, Field, PageHeader } from '@nexmind/ui';
import { Input, Select, Textarea } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { api } from '@/lib/api';
import { formatBytes, formatCents } from '@/lib/format';
import { can, getPlatformUser } from '@/lib/platform';
import { createPlan, updatePlan } from './actions';

export const metadata = { title: 'Planos e módulos · Painel NexMind' };

interface Plan {
  code: string;
  name: string;
  description: string | null;
  maxUsers: number | null;
  maxStorageBytes: number | null;
  priceCents: number | null;
  billingPeriod: string;
  trialDays: number;
  aiMonthlyLimitCents: number | null;
  isActive: boolean;
  modules: string[];
  tenantCount: number;
  pricesVisible: boolean;
}

interface Module {
  code: string;
  name: string;
  isPremium: boolean;
}

const PERIOD: Record<string, string> = { mensal: 'Mensal', anual: 'Anual', outra: 'Outra' };

const FLASH = {
  criado: 'Plano criado.',
  atualizado: 'Plano atualizado. As assinaturas existentes mantêm os termos contratados.',
};

const money = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','));

function PlanFields({
  plan,
  modules,
  prices,
}: {
  plan?: Plan;
  modules: Module[];
  prices: boolean;
}) {
  const key = plan?.code ?? 'novo';
  return (
    <>
      <Field label="Nome comercial" htmlFor={`${key}-name`}>
        <Input id={`${key}-name`} name="name" defaultValue={plan?.name} required minLength={3} />
      </Field>
      <Field label="Periodicidade" htmlFor={`${key}-period`}>
        <Select
          id={`${key}-period`}
          name="billingPeriod"
          defaultValue={plan?.billingPeriod ?? 'mensal'}
        >
          {Object.entries(PERIOD).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Dias de avaliação" htmlFor={`${key}-trial`}>
        <Input
          id={`${key}-trial`}
          name="trialDays"
          type="number"
          min={0}
          max={365}
          defaultValue={plan?.trialDays ?? 30}
        />
      </Field>
      <Field label="Usuários (vazio = ilimitado)" htmlFor={`${key}-users`}>
        <Input
          id={`${key}-users`}
          name="maxUsers"
          type="number"
          min={1}
          defaultValue={plan?.maxUsers ?? ''}
        />
      </Field>
      <Field label="Armazenamento em GB (vazio = ilimitado)" htmlFor={`${key}-gb`}>
        <Input
          id={`${key}-gb`}
          name="storageGb"
          inputMode="decimal"
          defaultValue={plan?.maxStorageBytes ? String(plan.maxStorageBytes / 1024 ** 3) : ''}
        />
      </Field>
      <Field label="Situação" htmlFor={`${key}-active`}>
        <Select
          id={`${key}-active`}
          name="isActive"
          defaultValue={plan?.isActive === false ? 'false' : 'true'}
        >
          <option value="true">Ativo (pode ser contratado)</option>
          <option value="false">Inativo</option>
        </Select>
      </Field>
      {prices ? (
        <>
          <Field label="Preço de referência (R$)" htmlFor={`${key}-price`}>
            <Input
              id={`${key}-price`}
              name="price"
              inputMode="decimal"
              defaultValue={money(plan?.priceCents ?? null)}
            />
          </Field>
          <Field label="Teto mensal do NexMind AI (R$)" htmlFor={`${key}-ai`}>
            <Input
              id={`${key}-ai`}
              name="aiLimit"
              inputMode="decimal"
              defaultValue={money(plan?.aiMonthlyLimitCents ?? null)}
            />
          </Field>
        </>
      ) : null}
      <input type="hidden" name="pricesVisible" value={String(prices)} />
      <Field label="Descrição" htmlFor={`${key}-desc`}>
        <Textarea
          id={`${key}-desc`}
          name="description"
          defaultValue={plan?.description ?? ''}
          rows={2}
        />
      </Field>
      <fieldset className="md:col-span-3">
        <legend className="mb-2 font-medium">Módulos</legend>
        <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((m) => (
            <label key={m.code} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="modules"
                value={m.code}
                defaultChecked={plan?.modules.includes(m.code) ?? false}
              />
              {m.name}
              {m.isPremium ? <Badge tone="info">premium</Badge> : null}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Motivo" htmlFor={`${key}-reason`}>
        <Input id={`${key}-reason`} name="reason" required minLength={10} />
      </Field>
    </>
  );
}

export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, user, { items, modules }] = await Promise.all([
    searchParams,
    getPlatformUser(),
    api<{ items: Plan[]; modules: Module[] }>('/v1/platform/plans'),
  ]);
  const manage = can(user, 'platform:plans:manage');
  const prices = items[0]?.pricesVisible ?? can(user, 'platform:prices:read');
  return (
    <>
      <PageHeader
        title="Planos e módulos"
        description="Editar um plano não muda as assinaturas existentes: cada uma guarda os termos contratados."
      />
      <Flash ok={sp.ok} erro={sp.erro} messages={FLASH} />
      <div className="grid gap-6 lg:grid-cols-3">
        {items.map((p) => (
          <Card key={p.code}>
            <CardHeader
              title={p.name}
              description={p.description ?? undefined}
              action={
                <Badge tone={p.isActive ? 'ok' : 'warn'}>{p.isActive ? 'Ativo' : 'Inativo'}</Badge>
              }
            />
            <dl className="grid grid-cols-3 gap-3 border-b border-line p-5 text-sm">
              <div>
                <dt className="text-fg-muted">Clientes</dt>
                <dd className="tabular-nums font-medium">{p.tenantCount}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Usuários</dt>
                <dd className="tabular-nums font-medium">{p.maxUsers ?? 'Ilimitado'}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Armazenamento</dt>
                <dd className="font-medium">{formatBytes(p.maxStorageBytes)}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Preço</dt>
                <dd className="tabular-nums">{prices ? formatCents(p.priceCents) : 'Restrito'}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Periodicidade</dt>
                <dd>{PERIOD[p.billingPeriod] ?? p.billingPeriod}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Avaliação</dt>
                <dd>{p.trialDays} dias</dd>
              </div>
            </dl>
            <ul className="space-y-1 p-5 text-sm">
              {p.modules.map((m) => (
                <li key={m} className="font-mono text-xs text-fg-muted">
                  ✓ {m}
                </li>
              ))}
            </ul>
            {manage ? (
              <details className="border-t border-line p-5 text-sm">
                <summary className="cursor-pointer font-medium">Editar plano</summary>
                <form action={updatePlan} className="mt-4 grid gap-3">
                  <input type="hidden" name="code" value={p.code} />
                  <PlanFields plan={p} modules={modules} prices={prices} />
                  <Button type="submit" variant="secondary">
                    Salvar plano
                  </Button>
                </form>
              </details>
            ) : null}
          </Card>
        ))}
      </div>
      {manage ? (
        <Card className="mt-6">
          <CardHeader title="Novo plano" />
          <form action={createPlan} className="grid gap-3 p-5 text-sm md:grid-cols-3">
            <Field label="Código" htmlFor="novo-code">
              <Input id="novo-code" name="code" required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
            </Field>
            <PlanFields modules={modules} prices={prices} />
            <div className="md:col-span-3">
              <Button type="submit">Criar plano</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </>
  );
}
