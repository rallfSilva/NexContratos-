import { type HealthCheck, healthCheckSchema } from '@nexmind/contracts';

async function fetchApiHealth(): Promise<HealthCheck | null> {
  const baseUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3333';
  try {
    const res = await fetch(`${baseUrl}/v1/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    return healthCheckSchema.parse(await res.json());
  } catch {
    return null;
  }
}

const LABELS: Record<string, string> = { postgres: 'Banco de dados', redis: 'Filas e cache' };

/** Estado real da API e das dependências, consultado no servidor a cada requisição. */
export async function ApiStatus() {
  const health = await fetchApiHealth();
  const items = health
    ? Object.entries(health.dependencies).map(([key, status]) => ({
        label: LABELS[key] ?? key,
        up: status === 'up',
      }))
    : [];

  return (
    <section
      aria-labelledby="status-title"
      className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <h2
        id="status-title"
        className="text-sm font-semibold uppercase tracking-wide text-brand-deep"
      >
        Situação dos serviços
      </h2>
      <ul className="mt-4 space-y-2 text-sm">
        <li className="flex items-center justify-between gap-4">
          <span>API</span>
          <StatusBadge up={health !== null} />
        </li>
        {items.map((item) => (
          <li key={item.label} className="flex items-center justify-between gap-4">
            <span>{item.label}</span>
            <StatusBadge up={item.up} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatusBadge({ up }: { up: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        up ? 'bg-green-50 text-status-ok' : 'bg-red-50 text-status-critical'
      }`}
    >
      <span aria-hidden="true">{up ? '●' : '○'}</span>
      {up ? 'Disponível' : 'Indisponível'}
    </span>
  );
}
