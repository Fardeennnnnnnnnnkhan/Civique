'use client';

import { useSite } from '@/lib/site';
import type { ReactNode } from 'react';
import { FiChevronDown } from 'react-icons/fi';
import { Icon, PageHeader, CityMapArt } from '@/components/ui';
import { PublicFooter, PublicFrame } from './frame';

export type DocSection = { id: string; title: string; body: ReactNode };
/** Help, privacy and accessibility: sections with a side list that jumps to them. */
export function DocPage({ hadSession, title, note, sections }: { hadSession: boolean; title: string; note: string; sections: DocSection[] }) {
  return <PublicFrame hadSession={hadSession}>
    <div className="cq-content">
      <PageHeader title={title} note={note} />
      <div className="cq-settings cq-docgrid">
        <nav aria-label={title}>{sections.map((section) => <a key={section.id} href={`#${section.id}`} className="cq-nav">{section.title}</a>)}</nav>
        <div className="cq-doc">{sections.map((section) => <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`}><h2 id={`${section.id}-title`} className="cq-section">{section.title}</h2>{section.body}</section>)}</div>
        <aside className="cq-splitart"><CityMapArt /></aside>
      </div>
    </div>
    <PublicFooter />
  </PublicFrame>;
}

export function Faq({ items }: { items: Array<{ question: string; answer: string }> }) {
  return <div>{items.map(({ question, answer }) => <details key={question} className="cq-faq"><summary>{question}<Icon as={FiChevronDown} /></summary><p className="cq-muted">{answer}</p></details>)}</div>;
}
export const Bullets = ({ items }: { items: string[] }) => <ul className="cq-bullets">{items.map((item) => <li key={item}>{item}</li>)}</ul>;

/** How to reach the people who run this city's Civique, or that this is not decided yet. */
export function Contact({ gap }: { gap: string }) {
  const site = useSite();
  if (!site) return null;
  return site.supportEmail ? <p><a className="cq-link" href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a></p> : <p className="cq-strong">{gap}</p>;
}
