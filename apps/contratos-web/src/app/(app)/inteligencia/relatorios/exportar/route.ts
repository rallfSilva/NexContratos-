import type { NextRequest } from 'next/server';
import { proxyFile } from '@/lib/proxy-file';

const KEYS = ['kind', 'format', 'contractId', 'organizationId', 'periodStart', 'periodEnd', 'days'];

/** XLSX ou CSV de um relatório da central, na hora (a API valida os filtros). */
export async function GET(req: NextRequest) {
  const qs = new URLSearchParams();
  for (const k of KEYS) {
    const v = req.nextUrl.searchParams.get(k);
    if (v) qs.set(k, v.slice(0, 100));
  }
  return proxyFile(`/v1/reports/export?${qs}`);
}
