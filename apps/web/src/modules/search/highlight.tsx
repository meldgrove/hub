import { Fragment } from "react";
import { HIGHLIGHT_END, HIGHLIGHT_START } from "@hub/shared/api/search";

/** A snippet with the words that matched (between the highlight marks) highlighted. */
export function Highlighted({ text }: { text: string }) {
  const parts = text.split(HIGHLIGHT_START);
  return (
    <>
      {parts.map((part, index) => {
        if (index === 0) return <Fragment key={index}>{part.replaceAll(HIGHLIGHT_END, "")}</Fragment>;
        const end = part.indexOf(HIGHLIGHT_END);
        if (end < 0) return <Fragment key={index}>{part}</Fragment>;
        return (
          <Fragment key={index}>
            <mark className="bg-primary/15 text-foreground rounded-sm px-0.5">{part.slice(0, end)}</mark>
            {part.slice(end + HIGHLIGHT_END.length).replaceAll(HIGHLIGHT_END, "")}
          </Fragment>
        );
      })}
    </>
  );
}
