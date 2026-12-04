/**
 * Peças de HTML dos relatórios. Todo texto vindo do banco passa por `esc`. O layout segue a
 * identidade do Design System (tipografia sóbria, tabelas com linhas finas) e é pensado para A4.
 */

export const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const br = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—';

/** Data e hora no fuso do órgão. */
export const brDateTime = (d: Date | string | null | undefined, tz = 'America/Sao_Paulo') =>
  d
    ? new Intl.DateTimeFormat('pt-BR', {
        timeZone: tz,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(d))
    : '—';

export const text = (v: string | null | undefined) =>
  v
    ? `<p class="text">${esc(v).replace(/\n/g, '<br>')}</p>`
    : '<p class="muted">Não informado.</p>';

export function table(
  headers: string[],
  rows: (string | number | null)[][],
  empty: string,
): string {
  if (rows.length === 0) return `<p class="muted">${esc(empty)}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows
      .map((r) => `<tr>${r.map((c) => `<td>${c === null ? '—' : String(c)}</td>`).join('')}</tr>`)
      .join('')}</tbody></table>`;
}

/** Pares rótulo/valor em duas colunas (valores já escapados). */
export function facts(pairs: [string, string][]): string {
  return `<dl class="facts">${pairs
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v || '—'}</dd></div>`)
    .join('')}</dl>`;
}

export const section = (title: string, body: string) =>
  `<section><h2>${esc(title)}</h2>${body}</section>`;

export interface Letterhead {
  legalName: string;
  cnpj: string | null;
  city: string | null;
  uf: string | null;
  /** data URI da imagem do brasão, quando cadastrado. */
  coatOfArms: string | null;
}

export interface DocumentInfo {
  title: string;
  subtitle?: string;
  verificationCode: string;
  issuedAt: Date;
  issuedBy: string;
  timezone: string;
  /** Onde conferir o código no sistema (padrão: Fiscalização > Relatórios). */
  verifyPath?: string;
  /** Aviso adicional antes do rodapé (ex.: natureza de acompanhamento dos dados financeiros). */
  disclaimer?: string;
  /** Marca d'água repetida em todas as páginas (ex.: "MINUTA"). */
  watermark?: string;
}

const formatCnpj = (c: string) =>
  /^\d{14}$/.test(c) ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c;

const CSS = `
  @page { size: A4; margin: 18mm 16mm 22mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Noto Sans', 'DejaVu Sans', Arial, sans-serif; font-size: 10pt; color: #1f2933; margin: 0; }
  header.letterhead { display: flex; align-items: center; gap: 12px; border-bottom: 2px solid #1f3a5f; padding-bottom: 8px; margin-bottom: 14px; }
  header.letterhead img { height: 56px; width: auto; }
  header.letterhead .org { font-weight: 700; font-size: 12pt; text-transform: uppercase; letter-spacing: .02em; }
  header.letterhead .meta { color: #52606d; font-size: 9pt; }
  h1 { font-size: 15pt; margin: 0 0 2px; color: #1f3a5f; }
  .subtitle { color: #52606d; margin: 0 0 12px; }
  h2 { font-size: 11.5pt; color: #1f3a5f; border-bottom: 1px solid #cbd2d9; padding-bottom: 3px; margin: 18px 0 8px; }
  h3 { font-size: 10.5pt; margin: 12px 0 4px; }
  section { break-inside: auto; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: 9pt; }
  th, td { border-bottom: 1px solid #e4e7eb; padding: 4px 5px; text-align: left; vertical-align: top; }
  th { background: #f5f7fa; font-weight: 600; }
  tr { break-inside: avoid; }
  dl.facts { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin: 0 0 6px; }
  dl.facts div { break-inside: avoid; }
  dt { color: #52606d; font-size: 8.5pt; }
  dd { margin: 0; font-weight: 500; }
  .text { margin: 2px 0 8px; white-space: normal; }
  .muted { color: #7b8794; font-style: italic; }
  .badge { display: inline-block; padding: 0 6px; border-radius: 8px; background: #e4e7eb; font-size: 8.5pt; }
  .badge.critica, .badge.nao_conforme { background: #fde2e1; color: #8a1c1c; }
  .badge.alta, .badge.parcialmente_conforme, .badge.conforme_com_ressalvas { background: #fff3c4; color: #7c5e10; }
  .badge.conforme { background: #e3f9e5; color: #1f6f2b; }
  .photos { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  figure { margin: 0; break-inside: avoid; border: 1px solid #e4e7eb; padding: 6px; }
  figure img { width: 100%; max-height: 80mm; object-fit: contain; background: #f5f7fa; }
  figcaption { font-size: 8.5pt; color: #3e4c59; margin-top: 4px; word-break: break-word; }
  .hash { font-family: 'DejaVu Sans Mono', monospace; font-size: 7.5pt; color: #52606d; word-break: break-all; }
  .notice { margin-top: 20px; padding: 8px 10px; border: 1px solid #cbd2d9; background: #f5f7fa; font-size: 8.5pt; color: #3e4c59; }
  .signatures { margin-top: 28px; display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
  .watermark { position: fixed; top: 38%; left: 0; right: 0; text-align: center; font-size: 110pt; font-weight: 700; letter-spacing: .08em; color: rgba(180, 30, 30, .13); transform: rotate(-32deg); z-index: 0; }
  .draft { position: relative; z-index: 1; font-size: 11pt; line-height: 1.5; text-align: justify; }
  .draft h1 { font-size: 13pt; }
  .draft mark { background: #fff3c4; }
  .signatures div { border-top: 1px solid #52606d; padding-top: 4px; font-size: 9pt; text-align: center; }
`;

export function documentHtml(head: Letterhead, info: DocumentInfo, body: string): string {
  const place = [head.city, head.uf].filter(Boolean).join('/');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(info.title)}</title>
<style>${CSS}</style></head><body>
${info.watermark ? `<div class="watermark">${esc(info.watermark)}</div>` : ''}
<header class="letterhead">
  ${head.coatOfArms ? `<img src="${head.coatOfArms}" alt="Brasão">` : ''}
  <div><div class="org">${esc(head.legalName)}</div>
  <div class="meta">${head.cnpj ? `CNPJ ${esc(formatCnpj(head.cnpj))}` : ''}${place ? ` · ${esc(place)}` : ''}</div></div>
</header>
<h1>${esc(info.title)}</h1>
${info.subtitle ? `<p class="subtitle">${esc(info.subtitle)}</p>` : ''}
${body}
${info.disclaimer ? `<p class="muted">${esc(info.disclaimer)}</p>` : ''}
<div class="notice">
  Documento gerado pelo NexContratos em ${esc(brDateTime(info.issuedAt, info.timezone))}, a pedido de ${esc(info.issuedBy)}.
  <strong>Este documento não tem assinatura digital.</strong> A autenticidade pode ser conferida no sistema,
  em ${esc(info.verifyPath ?? 'Fiscalização > Relatórios > Conferir código')}, com o código de verificação
  <strong>${esc(info.verificationCode)}</strong>, que também informa se há versão mais nova.
</div>
</body></html>`;
}

/** Rodapé de cada página (modelo do Chromium: estilos precisam vir inline). */
export function footerTemplate(code: string): string {
  return `<div style="font-size:7.5pt;color:#52606d;width:100%;padding:0 16mm;display:flex;justify-content:space-between;font-family:Arial,sans-serif">
    <span>Sem assinatura digital · Código de verificação ${esc(code)}</span>
    <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;
}
