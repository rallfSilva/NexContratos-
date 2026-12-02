import path from 'node:path';
import type { NextConfig } from 'next';

// Em desenvolvimento, usa o .env da raiz do monorepo (a mesma fonte da API e do worker).
try {
  process.loadEnvFile(path.join(import.meta.dirname, '../../.env'));
} catch {
  // sem .env: valem as variáveis do ambiente (Docker, CI, produção)
}

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  transpilePackages: ['@nexmind/ui', '@nexmind/contracts', '@nexmind/web-auth'],
  poweredByHeader: false,
  // O selo do Next em desenvolvimento cobre o botão de recolher o menu (canto inferior esquerdo).
  devIndicators: false,
};

export default config;
