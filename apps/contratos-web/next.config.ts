import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  transpilePackages: ['@nexmind/ui', '@nexmind/contracts'],
  poweredByHeader: false,
};

export default config;
