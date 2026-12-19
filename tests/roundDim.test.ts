import { describe, expect, it } from 'vitest';
import { exportSingleItemToDxf } from '../src/core/dxfExporter';
import {
  createDefaultGlobalSettings,
  formatDimValue,
  getRoundDim,
  normalizeGlobalSettings,
  withRoundDim,
} from '../src/core/globalSettings';
import { bichVVuongModule } from '../src/flanges/bich-v-vuong';

/** Trích toàn bộ khối entity trên layer CUT (LWPOLYLINE / CIRCLE) trong chuỗi DXF */
function extractCutEntities(dxfText: string): string[] {
  const lines = dxfText.split(/\r?\n/);
  const entities: string[] = [];
  let i = 0;
  while (i < lines.length - 1) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && (val === 'LWPOLYLINE' || val === 'CIRCLE')) {
      const chunk: string[] = [code, val];
      i += 2;
      let isCut = false;
      while (i < lines.length - 1 && lines[i].trim() !== '0') {
        const c = lines[i].trim();
        const v = lines[i + 1].trim();
        if (c === '8' && v === 'CUT') isCut = true;
        chunk.push(c, v);
        i += 2;
      }
      if (isCut) entities.push(chunk.join('|'));
      continue;
    }
    i += 2;
  }
  return entities;
}

describe('roundDim & formatDimValue', () => {
  it('formatDimValue khi BAT (roundDim = true): lam tron so nguyen, giu doi xung .5', () => {
    expect(formatDimValue(150, true)).toBe('150');
    expect(formatDimValue(72.5, true)).toBe('72');
    expect(formatDimValue(137.5, true)).toBe('137');
    expect(formatDimValue(136.71, true)).toBe('137');
    expect(formatDimValue(114.25, true)).toBe('114');
    expect(formatDimValue(0, true)).toBe('0');
  });

  it('formatDimValue khi TAT (roundDim = false): so thuc toi da 2 chu so thap phan, cat so 0 thua', () => {
    expect(formatDimValue(150, false)).toBe('150');
    expect(formatDimValue(137.5, false)).toBe('137.5');
    expect(formatDimValue(142.3333, false)).toBe('142.33');
    expect(formatDimValue(142.3, false)).toBe('142.3');
    expect(formatDimValue(72.5, false)).toBe('72.5');
  });

  it('globalSettings mac dinh roundDim = true va dong bo 2 chieu voi pdfRoundSymmetricInteger', () => {
    const def = createDefaultGlobalSettings();
    expect(getRoundDim(def)).toBe(true);

    const off = withRoundDim(def, false);
    expect(getRoundDim(off)).toBe(false);
    expect(off.output.pdfRoundSymmetricInteger).toBe(false);

    const restored = normalizeGlobalSettings(JSON.parse(JSON.stringify(off)));
    expect(getRoundDim(restored)).toBe(false);
    expect(restored.output.pdfRoundSymmetricInteger).toBe(false);
  });

  it('toa do tam lo va entity CUT xuat DXF luon la so thuc chinh xac, doc lap voi roundDim', () => {
    const params = bichVVuongModule.createDefaultParams();
    params.L = 550; // tao buoc chia lo le (.5)
    params.W = 350;
    const computed = bichVVuongModule.compute(params);

    const dxfRounded = exportSingleItemToDxf(computed, {
      includeDim: true,
      includeMark: false,
      roundDim: true,
    });
    const dxfExact = exportSingleItemToDxf(computed, {
      includeDim: true,
      includeMark: false,
      roundDim: false,
    });

    const cutRounded = extractCutEntities(dxfRounded);
    const cutExact = extractCutEntities(dxfExact);
    expect(cutRounded.length).toBeGreaterThan(0);
    expect(cutRounded).toEqual(cutExact);
  });
});
