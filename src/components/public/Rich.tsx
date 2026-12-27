import { Fragment, type ReactNode } from "react";

/** A text with `{name}` places filled by elements, so each language can put a link where it belongs. */
export function Rich({ text, values }: { text: string; values: Record<string, ReactNode> }) {
  return (
    <>
      {text.split(/(\{\w+\})/).filter(Boolean).map((part, i) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        return <Fragment key={i}>{name !== undefined && Object.hasOwn(values, name) ? values[name] : part}</Fragment>;
      })}
    </>
  );
}
