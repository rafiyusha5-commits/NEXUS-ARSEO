import React from "react";
// next/link outside the application router: a plain link is enough for rendering checks. What only the router reads
// (prefetch, scroll) does not reach the element.
export default function Link({ href, children, prefetch, scroll, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean; scroll?: boolean }) {
  void prefetch; void scroll;
  return <a href={href} {...props}>{children}</a>;
}
