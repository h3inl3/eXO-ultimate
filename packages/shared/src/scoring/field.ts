/** A player's circle on the scoring field, in points. */
export const TOKEN = 64;

/** Ring size for a field: as large as fits without a teammate's token covering it, but never smaller than the token. */
export function ringRadius(w: number, h: number, players: number) {
  const long = Math.max(w, h);
  return Math.max(TOKEN, Math.min(92, Math.min(w, h) / 2, (2 * long - 32 * (players - 1)) / (players + 3)));
}

/** Evenly spaced along the longer side in two alternating rows, so the ring always fits around anyone. */
export function spot(i: number, players: number, w: number, h: number, r: number) {
  const [long, short] = w > h ? [w, h] : [h, w];
  const along = r + (i * (long - 2 * r)) / Math.max(1, players - 1);
  const across = i % 2 ? short - r : r;
  return w > h ? { x: along, y: across } : { x: across, y: along };
}
