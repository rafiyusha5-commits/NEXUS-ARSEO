"use client";

import type { ComponentProps } from "react";

/** A form that keeps what was entered. React resets a form when its action ends, so after a refusal of the database a person
 *  would write it all again. For forms that go away or get a new key after a success. */
export function EnteredForm(props: Omit<ComponentProps<"form">, "onReset">) {
  return <form {...props} onReset={event => event.preventDefault()}/>;
}
