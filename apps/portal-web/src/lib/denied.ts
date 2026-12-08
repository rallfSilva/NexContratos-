import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { ApiError } from './api';

/** Recusas da API que têm página própria (o resto segue como erro). */
const REASONS: Record<string, string> = {
  'mfa-required': 'mfa',
  'identity-unknown': 'sem-conta',
  'user-blocked': 'suspensa',
  'module-not-enabled': 'desligado',
  unavailable: 'desligado',
  forbidden: 'servidor',
};

/** Caminho da página de acesso negado para o erro; outros erros são relançados. */
export function deniedPath(error: unknown): string {
  unstable_rethrow(error);
  if (error instanceof ApiError) {
    const reason = REASONS[error.slug];
    if (reason) return `/acesso-negado?motivo=${reason}`;
  }
  throw error;
}
