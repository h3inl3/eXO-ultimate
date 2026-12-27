import type { ReactNode } from 'react';

/** The public contact address, shown on the privacy, support and delete-account pages. */
export const SUPPORT_EMAIL = 'support@exoteric.llc';
export const SupportLink = () => <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;

/** A page of plain text that anyone can open. */
export function Info({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article style={{ maxWidth: 680, margin: '0 auto', fontSize: 16, lineHeight: 1.6 }}>
      <h1 style={{ margin: 0, fontSize: 32, lineHeight: 1.2 }}>{title}</h1>
      {children}
    </article>
  );
}
