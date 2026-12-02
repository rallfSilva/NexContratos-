import { Injectable } from '@nestjs/common';
import type {
  DashboardAlert,
  Indicator,
  MyAssignment,
  SearchHit,
  SearchType,
} from '@nexmind/contracts';
import type { Transaction } from '@nexmind/database';
import type { TenantRequestContext } from '../auth/auth.types';

/** Contexto comum às extensões: transação já no órgão (RLS) e permissões do vínculo. */
export interface ExtensionContext {
  tx: Transaction;
  tenant: TenantRequestContext;
  permissions: Set<string>;
}

/** Provedor da busca global registrado por um produto. */
export interface SearchProvider {
  type: SearchType;
  /** O provedor decide se o perfil pode buscar neste tipo (permissão e módulo). */
  allowed(ctx: ExtensionContext): Promise<boolean>;
  run(ctx: ExtensionContext, pattern: string, limit: number): Promise<SearchHit[]>;
}

/** Contribuição de um produto para o painel e para a Minha área. */
export interface DashboardContributor {
  /** Indicadores pelas chaves que o produto atende (disponíveis ou com motivo próprio). */
  indicators(ctx: ExtensionContext): Promise<Indicator[]>;
  /** Alertas calculados e os nomes dos tipos de alerta que o produto passou a cobrir. */
  alerts(ctx: ExtensionContext): Promise<{ items: DashboardAlert[]; covered: string[] }>;
  /** Contratos sob responsabilidade do usuário; `null` se o produto não se aplica. */
  assignments(ctx: ExtensionContext): Promise<MyAssignment[] | null>;
}

/**
 * Ponto de extensão do core (ADR-001: o core não importa produtos). Cada produto registra
 * seus provedores ao iniciar o módulo; o core só chama as interfaces.
 */
@Injectable()
export class ExtensionRegistry {
  readonly search: SearchProvider[] = [];
  readonly dashboard: DashboardContributor[] = [];

  registerSearch(provider: SearchProvider): void {
    this.search.push(provider);
  }

  registerDashboard(contributor: DashboardContributor): void {
    this.dashboard.push(contributor);
  }
}
