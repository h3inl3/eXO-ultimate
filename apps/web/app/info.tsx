import type { ReactNode } from 'react';

/** A page of plain text that anyone can open. */
export function Info({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article style={{ maxWidth: 680, margin: '0 auto', fontSize: 16, lineHeight: 1.6 }}>
      <h1 style={{ margin: 0, fontSize: 32, lineHeight: 1.2 }}>{title}</h1>
      {children}
    </article>
  );
}
