import { existsSync } from 'node:fs';
import { type Browser, chromium } from 'playwright-core';
import { footerTemplate } from './html.js';

/** Caminhos onde o Chromium costuma estar (imagem Alpine do worker, CI e desenvolvimento). */
const KNOWN_PATHS = [
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/opt/pw-browsers/chromium',
  '/usr/bin/google-chrome',
];

export function findChromium(configured?: string): string | null {
  if (configured) return existsSync(configured) ? configured : null;
  return KNOWN_PATHS.find((p) => existsSync(p)) ?? null;
}

/**
 * Converte HTML em PDF A4 no Chromium sem rede e sem JavaScript: o HTML já traz tudo embutido
 * (imagens em data URI), então qualquer pedido externo é bloqueado. Um navegador por processo,
 * reaberto se cair; cada relatório usa um contexto próprio e descartado.
 */
export class PdfRenderer {
  private browser: Promise<Browser> | null = null;

  constructor(
    private readonly executablePath: string,
    private readonly timeoutMs = 60_000,
  ) {}

  private launch(): Promise<Browser> {
    if (!this.browser) {
      const started = chromium.launch({
        executablePath: this.executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
      });
      this.browser = started;
      started
        .then((b) => b.on('disconnected', () => (this.browser = null)))
        .catch(() => (this.browser = null));
    }
    return this.browser;
  }

  async render(html: string, verificationCode: string): Promise<Buffer> {
    const browser = await this.launch();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      await context.route('**/*', (route) =>
        route.request().url().startsWith('data:') ? route.continue() : route.abort(),
      );
      const page = await context.newPage();
      page.setDefaultTimeout(this.timeoutMs);
      await page.setContent(html, { waitUntil: 'load' });
      return await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: footerTemplate(verificationCode),
        margin: { top: '16mm', bottom: '18mm', left: '16mm', right: '16mm' },
      });
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await (await b).close().catch(() => undefined);
  }
}
