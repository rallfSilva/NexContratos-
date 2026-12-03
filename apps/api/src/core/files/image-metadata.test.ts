import { describe, expect, it } from 'vitest';
import { MIME } from './file-type';
import { readImageMetadata, stripImageMetadata } from './image-metadata';
import { BOA_VISTA, buildJpeg, buildPng, buildWebp } from './testing/fixtures';

const expected = {
  make: 'Câmera Teste',
  model: 'Modelo X',
  capturedAt: '2026-05-10T14:32:05',
  capturedAtOffset: '-04:00',
  gps: { latitude: 2.8195, longitude: -60.6714 },
  embedded: true,
};

describe('metadados de fotos', () => {
  it.each([
    ['JPEG', buildJpeg, MIME.jpeg],
    ['PNG', buildPng, MIME.png],
    ['WebP', buildWebp, MIME.webp],
  ] as const)(
    '%s: lê câmera, data e localização e retira tudo sem tocar na imagem',
    (_l, build, mime) => {
      const original = build(BOA_VISTA);
      expect(readImageMetadata(original, mime)).toEqual(expected);

      const clean = stripImageMetadata(original, mime);
      expect(clean.length).toBeLessThan(original.length);
      expect(readImageMetadata(clean, mime)).toEqual({ embedded: false });
      // Sem metadados, o arquivo fica idêntico ao que seria gerado sem EXIF.
      expect(clean.equals(build())).toBe(true);
      expect(clean.toString('latin1')).not.toContain('xmpmeta');
    },
  );

  it('não mexe em foto sem metadados', () => {
    const plain = buildJpeg();
    expect(stripImageMetadata(plain, MIME.jpeg)).toBe(plain);
    expect(readImageMetadata(plain, MIME.jpeg)).toEqual({ embedded: false });
  });

  it('ignora coordenadas impossíveis e EXIF corrompido', () => {
    const bad = buildJpeg({ gps: { lat: [95, 0, 0], latRef: 'N', lon: [10, 0, 0], lonRef: 'E' } });
    expect(readImageMetadata(bad, MIME.jpeg)).toEqual({ embedded: true });
    const broken = buildJpeg(BOA_VISTA);
    broken.write('XX', 23, 'latin1'); // ordem de bytes inválida no TIFF
    expect(readImageMetadata(broken, MIME.jpeg)).toEqual({ embedded: true });
  });
});
