/** Is app version `v` older than `min`? Compares numbers, so 0.10.0 is newer than 0.9.0. */
export function olderThan(v: string, min: string): boolean {
  const [a, b] = [v, min].map((s) => s.split('.').map(Number)) as [number[], number[]];
  const i = [0, 1, 2].find((n) => (a[n] ?? 0) !== (b[n] ?? 0));
  return i !== undefined && (a[i] ?? 0) < (b[i] ?? 0);
}
