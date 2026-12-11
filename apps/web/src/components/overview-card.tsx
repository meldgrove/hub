import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";

/** A card on the overview: a titled region with a hint, for the parts of the modules. */
export function OverviewCard(props: {
  id: string;
  title: string;
  hint: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card role="region" aria-labelledby={props.id}>
      <CardHeader>
        <CardTitle>
          <h2 id={props.id} className="flex items-center gap-2">
            <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
              {props.icon}
            </span>
            {props.title}
          </h2>
        </CardTitle>
        <CardDescription>{props.hint}</CardDescription>
      </CardHeader>
      <CardContent>{props.children}</CardContent>
    </Card>
  );
}
