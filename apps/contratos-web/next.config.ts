import path from 'node:path';
import type { NextConfig } from 'next';

// Em desenvolvimento, usa o .env da raiz do monorepo (a mesma fonte da API e do worker).
try {
  process.loadEnvFile(path.join(import.meta.dirname, '../../.env'));
} catch {
  // sem .env: valem as variáveis do ambiente (Docker, CI, produção)
}

// Versão mostrada no app e no service worker: APP_VERSION do deploy ou a data do build.
const version =
  process.env.APP_VERSION ?? new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

const config: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: version },
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  transpilePackages: ['@nexmind/ui', '@nexmind/contracts', '@nexmind/web-auth'],
  poweredByHeader: false,
  // O selo do Next em desenvolvimento cobre o botão de recolher o menu (canto inferior esquerdo).
  devIndicators: false,
  // Upload de documentos de fornecedor passa por ação de servidor (limite da API: 10 MB).
  experimental: { serverActions: { bodySizeLimit: '26mb' } },
};

export default config;
