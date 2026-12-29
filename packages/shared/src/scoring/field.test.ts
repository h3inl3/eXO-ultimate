import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOKEN, ringRadius, spot } from './field.ts';

test('the ring stays on the field and clear of teammates, whoever has the disc', () => {
  // Approximate fields on an iPhone SE and an iPhone 15, portrait then landscape. Shorter ones let a teammate overlap the ring.
  for (const [w, h] of [[351, 440], [369, 550], [475, 290], [540, 293]] as const) {
    for (const players of [5, 7]) {
      const r = ringRadius(w, h, players);
      const at = Array.from({ length: players }, (_, i) => spot(i, players, w, h, r));
      at.forEach((a, i) => {
        assert.ok(a.x >= r - 0.01 && a.x <= w - r + 0.01 && a.y >= r - 0.01 && a.y <= h - r + 0.01, `${w}x${h}: ring ${i} leaves the field`);
        at.forEach((b, j) => {
          if (i === j) return;
          const gap = Math.hypot(a.x - b.x, a.y - b.y) - TOKEN / 2 - r;
          assert.ok(gap > -1, `${w}x${h}, ${players} players: ${j} covers ${i}'s ring by ${-gap}`);
        });
      });
    }
  }
});
