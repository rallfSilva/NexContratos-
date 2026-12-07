import { Badge, Button, Card, CardHeader, EmptyState, inputClass, PageHeader } from '@nexmind/ui';
import { api } from '@/lib/api';
import { can, getPlatformUser } from '@/lib/platform';
import { addExchangeRate, addPrice, blockTenant, unblockTenant } from './actions';

export const metadata = { title: 'NexMind AI · Painel NexMind' };

interface Overview {
  providers: {
    text: { name: string; models: Record<'rapido' | 'padrao' | 'completo', string> } | null;
    embedding: { name: string; model: string; dimensions: number } | null;
  };
  tenants: {
    tenantId: string;
    tenantName: string;
    moduleEnabled: boolean;
    features: string[];
    monthlyBudgetBrl: number;
    termsVersion: string | null;
    termsAcceptedAt: string | null;
    blockedAt: string | null;
    blockedReason: string | null;
    spentBrl: number;
    requests: number;
    errors: number;
    priceMissing: number;
  }[];
}

interface Prices {
  prices: {
    id: string;
    provider: string;
    model: string;
    currency: string;
    inputPerMTok: number;
    outputPerMTok: number;
    validFrom: string;
  }[];
  exchangeRates: { currency: string; validFrom: string; rateBrl: number }[];
}

const FLASH: Record<string, string> = {
  bloqueado: 'NexMind AI suspenso para o cliente.',
  liberado: 'Suspensão retirada.',
  preco: 'Preço registrado.',
  cambio: 'Câmbio registrado.',
};

const reais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * NexMind AI na plataforma: provedores configurados (sem chave), preços, câmbio, consumo de cada
 * cliente (sem conteúdo) e suspensão de emergência. A configuração de cada órgão é dele.
 */
export default async function AiPlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const [sp, user, overview, prices] = await Promise.all([
    searchParams,
    getPlatformUser(),
    api<Overview>('/v1/platform/ai'),
    api<Prices>('/v1/platform/ai/prices'),
  ]);
  const manage = can(user, 'platform:ai:manage');
  const { providers } = overview;
  return (
    <>
      <PageHeader
        title="NexMind AI"
        description="Provedores, preços, consumo dos clientes e suspensão de emergência. As chaves ficam só no servidor."
      />
      {sp.ok && FLASH[sp.ok] ? (
        <p role="status" className="mb-4 rounded border border-line bg-surface p-3 text-sm">
          {FLASH[sp.ok]}
        </p>
      ) : null}
      {sp.erro ? (
        <p
          role="alert"
          className="mb-4 rounded border border-line bg-surface p-3 text-sm text-critical-fg"
        >
          {sp.erro}
        </p>
      ) : null}
      <div className="space-y-6">
        <Card>
          <CardHeader title="Provedores" />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-fg-muted">Geração de texto</dt>
              <dd>
                {providers.text
                  ? `${providers.text.name}: ${providers.text.models.rapido} · ${providers.text.models.padrao} · ${providers.text.models.completo}`
                  : 'pendente de configuração (ANTHROPIC_API_KEY)'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Busca por sentido</dt>
              <dd>
                {providers.embedding
                  ? `${providers.embedding.name}: ${providers.embedding.model} (${providers.embedding.dimensions} dimensões)`
                  : 'pendente de configuração (GEMINI_API_KEY)'}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader title="Clientes" description="Consumo do mês corrente, sem o conteúdo." />
          {overview.tenants.length === 0 ? (
            <EmptyState title="Nenhum cliente" />
          ) : (
            <ul className="divide-y divide-line">
              {overview.tenants.map((t) => (
                <li key={t.tenantId} className="space-y-3 p-5" data-testid="ai-tenant">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{t.tenantName}</p>
                    <div className="flex gap-2">
                      <Badge tone={t.moduleEnabled ? 'info' : 'neutral'}>
                        {t.moduleEnabled ? 'No plano' : 'Fora do plano'}
                      </Badge>
                      {t.blockedAt ? <Badge tone="critical">Suspenso</Badge> : null}
                      {t.priceMissing > 0 ? <Badge tone="warn">Sem preço</Badge> : null}
                    </div>
                  </div>
                  <dl className="grid gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-fg-muted">Gasto / orçamento</dt>
                      <dd className="tabular-nums">
                        {reais.format(t.spentBrl)} / {reais.format(t.monthlyBudgetBrl)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-fg-muted">Pedidos · erros</dt>
                      <dd className="tabular-nums">
                        {t.requests} · {t.errors}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-fg-muted">Termo</dt>
                      <dd>{t.termsVersion ?? 'não aceito'}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-fg-muted">Funcionalidades</dt>
                      <dd>{t.features.length ? t.features.join(', ') : 'nenhuma'}</dd>
                    </div>
                  </dl>
                  {t.blockedAt ? (
                    <p className="text-xs text-fg-muted">Motivo: {t.blockedReason}</p>
                  ) : null}
                  {manage && !t.blockedAt ? (
                    <form action={blockTenant} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="tenantId" value={t.tenantId} />
                      <label className="min-w-72 flex-1 text-sm">
                        Motivo da suspensão
                        <input
                          name="reason"
                          required
                          minLength={10}
                          maxLength={500}
                          className={inputClass}
                        />
                      </label>
                      <Button type="submit" variant="secondary">
                        Suspender
                      </Button>
                    </form>
                  ) : null}
                  {manage && t.blockedAt ? (
                    <form action={unblockTenant}>
                      <input type="hidden" name="tenantId" value={t.tenantId} />
                      <Button type="submit" variant="secondary">
                        Retirar suspensão
                      </Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Preços e câmbio"
            description="Valores por milhão de tokens. Sem preço e câmbio vigentes, a chamada é barrada."
          />
          <div className="overflow-x-auto p-5">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-fg-muted">
                  <th className="py-1">Provedor</th>
                  <th>Modelo</th>
                  <th>Entrada</th>
                  <th>Saída</th>
                  <th>Vigência</th>
                </tr>
              </thead>
              <tbody>
                {prices.prices.map((p) => (
                  <tr key={p.id} className="border-t border-line">
                    <td className="py-1">{p.provider}</td>
                    <td>{p.model}</td>
                    <td className="tabular-nums">
                      {p.currency} {p.inputPerMTok}
                    </td>
                    <td className="tabular-nums">
                      {p.currency} {p.outputPerMTok}
                    </td>
                    <td>{p.validFrom}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-sm">
              Câmbio:{' '}
              {prices.exchangeRates.length
                ? prices.exchangeRates
                    .map((r) => `${r.currency} ${r.rateBrl} desde ${r.validFrom}`)
                    .join(' · ')
                : 'nenhum cadastrado (chamadas em dólar ficam barradas)'}
            </p>
          </div>
          {manage ? (
            <div className="grid gap-6 border-t border-line p-5 lg:grid-cols-2">
              <form action={addPrice} className="grid gap-2 text-sm sm:grid-cols-2">
                <p className="font-medium sm:col-span-2">Novo preço</p>
                <Input name="provider" label="Provedor" placeholder="anthropic" />
                <Input name="model" label="Modelo" placeholder="claude-sonnet-5-5" />
                <Input name="inputPerMTok" label="Entrada" />
                <Input name="outputPerMTok" label="Saída" />
                <Input name="cacheReadPerMTok" label="Leitura de cache" required={false} />
                <Input name="cacheWritePerMTok" label="Escrita de cache" required={false} />
                <Input name="currency" label="Moeda" placeholder="USD" required={false} />
                <Input name="validFrom" label="Vale a partir de" type="date" />
                <div className="sm:col-span-2">
                  <Button type="submit">Registrar preço</Button>
                </div>
              </form>
              <form action={addExchangeRate} className="grid gap-2 text-sm sm:grid-cols-2">
                <p className="font-medium sm:col-span-2">Novo câmbio</p>
                <Input name="currency" label="Moeda" placeholder="USD" />
                <Input name="rateBrl" label="Valor em reais" placeholder="5,40" />
                <Input name="validFrom" label="Vale a partir de" type="date" />
                <div className="sm:col-span-2">
                  <Button type="submit">Registrar câmbio</Button>
                </div>
              </form>
            </div>
          ) : null}
        </Card>
      </div>
    </>
  );
}

function Input({
  name,
  label,
  type = 'text',
  placeholder,
  required = true,
}: {
  name: string;
  label: string;
  type?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        placeholder={placeholder}
        required={required}
        className={inputClass}
      />
    </label>
  );
}
