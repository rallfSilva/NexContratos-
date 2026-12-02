import type { SVGProps } from 'react';
import { LOGO_MARKUP } from './logo-markup';

type Variant = keyof typeof LOGO_MARKUP;

interface LogoProps extends Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'children'> {
  /** light: fundo branco; dark: fundo #0B1F2A ou #1E5470; mono: uma cor só (currentColor). */
  variant?: Variant;
  title?: string;
}

function Svg({
  variant = 'light',
  viewBox,
  title = 'NexMind',
  ...props
}: LogoProps & { viewBox: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      role="img"
      aria-label={title}
      // Marcação estática gerada dos arquivos oficiais da marca (scripts/generate-logo.mjs).
      dangerouslySetInnerHTML={{ __html: LOGO_MARKUP[variant] }}
      {...props}
    />
  );
}

/** Logo completa NexMind. Largura mínima de 120 px (docs/brand/BRAND.md). */
export function NexMindLogo(props: LogoProps) {
  return <Svg viewBox="90 120 310 76" {...props} />;
}

/** Só o símbolo (circuito no círculo): favicon, sidebar recolhida. Mínimo de 24 px. */
export function NexMindSymbol(props: LogoProps) {
  return <Svg viewBox="90 120 66 76" {...props} />;
}
