import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { OcrEngine } from './extract.js';

const run = promisify(execFile);

/**
 * OCR com o Tesseract (idioma `por`) e o pdftoppm (Poppler) para rasterizar PDF digitalizado.
 * Cada chamada tem tempo máximo e saída limitada; os arquivos temporários são apagados.
 * Ligado com OCR_MODE=worker; os binários vêm na imagem do worker.
 */
export function tesseractOcr(opts: {
  lang: string;
  timeoutMs: number;
  tesseractPath?: string;
  pdftoppmPath?: string;
}): OcrEngine {
  const tesseract = opts.tesseractPath ?? 'tesseract';
  const pdftoppm = opts.pdftoppmPath ?? 'pdftoppm';
  const exec = (cmd: string, args: string[]) =>
    run(cmd, args, {
      timeout: opts.timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
      killSignal: 'SIGKILL',
      env: { ...process.env, OMP_THREAD_LIMIT: '1' },
    });
  const withDir = async <T>(work: (dir: string) => Promise<T>): Promise<T> => {
    const dir = await mkdtemp(join(tmpdir(), 'nexmind-ocr-'));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const read = async (image: string) =>
    (await exec(tesseract, [image, 'stdout', '-l', opts.lang, '--psm', '3'])).stdout;

  return {
    image: (content, mimeType) =>
      withDir(async (dir) => {
        const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/tiff' ? 'tif' : 'jpg';
        const file = join(dir, `entrada.${ext}`);
        await writeFile(file, content);
        return read(file);
      }),
    pdf: (content, maxPages) =>
      withDir(async (dir) => {
        const file = join(dir, 'entrada.pdf');
        await writeFile(file, content);
        await exec(pdftoppm, [
          '-r',
          '200',
          '-gray',
          '-png',
          '-f',
          '1',
          '-l',
          String(maxPages),
          file,
          join(dir, 'p'),
        ]);
        const images = (await readdir(dir)).filter((n) => /^p-\d+\.png$/.test(n)).sort();
        const texts: string[] = [];
        for (const img of images) texts.push(await read(join(dir, img)));
        return texts.join('\n\n');
      }),
  };
}
