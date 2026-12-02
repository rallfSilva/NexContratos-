// Gera src/logo-markup.ts a partir dos SVGs oficiais em brand/ (sem alterar o desenho).
import { readFileSync, writeFileSync } from 'node:fs';

const inner = (file) => {
  const svg = readFileSync(new URL(`../brand/${file}`, import.meta.url), 'utf8');
  return svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).trim();
};

const out = `// GERADO por scripts/generate-logo.mjs a partir de brand/*.svg. Não edite à mão.
export const LOGO_MARKUP = {
  light: ${JSON.stringify(inner('nexmind-logo.svg'))},
  dark: ${JSON.stringify(inner('nexmind-logo-dark.svg'))},
  mono: ${JSON.stringify(inner('nexmind-logo-mono.svg'))},
} as const;
`;
writeFileSync(new URL('../src/logo-markup.ts', import.meta.url), out);
