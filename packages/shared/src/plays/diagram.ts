import type { z } from 'zod';
import type { playDiagram } from '../schemas.ts';

/**
 * Play diagram document. Coordinates are normalized 0–1 across the full field
 * (70×40 yd playing field + two 20 yd endzones = 110×40 yd), so a diagram
 * renders identically on phone, tablet and desktop.
 */
export const FIELD_YARDS = { length: 110, width: 40, endzone: 20 } as const;

export type PlayDiagram = z.infer<typeof playDiagram>;
export type FieldView = PlayDiagram['field']['view'];
export type Frame = PlayDiagram['frames'][number];
export type Token = Frame['tokens'][number];
export type Path = Frame['paths'][number];

export function emptyDiagram(): PlayDiagram {
  return { field: { orientation: 'vertical', view: 'full' }, frames: [{ tokens: [], disc: { x: 0.5, y: 0.5 }, paths: [] }] };
}

/** Linear interpolation of token positions between two frames (for playback animation). */
export function interpolate(a: Frame, b: Frame, t: number): Token[] {
  return a.tokens.map((tok) => {
    const next = b.tokens.find((n) => n.id === tok.id);
    if (!next) return tok;
    return { ...tok, x: tok.x + (next.x - tok.x) * t, y: tok.y + (next.y - tok.y) * t };
  });
}
