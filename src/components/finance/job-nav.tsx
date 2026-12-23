import Link from "next/link";

/** ‹ 2 из 5 › in the head of a card: the previous and the next thing to do. */
export function JobNav({ at, count, previous, next }: { at: number; count: number; previous: string | null; next: string | null }) {
  const step = (href: string | null, label: string, sign: string) => href ? <Link className="ghost" href={href} prefetch={false} scroll={false} aria-label={label}>{sign}</Link> : <span className="job-end" aria-hidden="true">{sign}</span>;
  return <nav className="job-nav" aria-label="Дела по порядку">{step(previous, "Предыдущее дело", "‹")}<span>{at} из {count}</span>{step(next, "Следующее дело", "›")}</nav>;
}
