import { Fragment, useId, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Star } from "lucide-react";
import { formatEntryRef, type EntryStatus, type EntryType, type Impact } from "@hub/shared/api/logbook";
import { Badge } from "@/ui/components/badge";
import { Checkbox } from "@/ui/components/checkbox";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/ui/components/field";
import { useT } from "@/i18n";
import { messages } from "./messages";

/** LB-12, as a link to the entry. */
export function EntryLink(props: { number: number; title?: string; className?: string }) {
  const ref = formatEntryRef(props.number);
  return (
    <Link
      to="/logbook/$ref"
      params={{ ref }}
      className={props.className ?? "font-medium underline-offset-4 hover:underline"}
    >
      {props.title ? (
        <>
          <span className="text-muted-foreground font-mono text-xs">{ref}</span> {props.title}
        </>
      ) : (
        ref
      )}
    </Link>
  );
}

/** What an entry is: an update, a learning, a logged decision or a proposal. */
export function TypeBadge(props: { type: EntryType; isProposal: boolean }) {
  const t = useT(messages);
  return <Badge variant="outline">{props.isProposal ? t("proposal") : t(props.type)}</Badge>;
}

/** Where a proposal stands; logged entries show none. */
export function StatusBadge(props: { status: EntryStatus; superseded?: boolean }) {
  const t = useT(messages);
  if (props.superseded) return <Badge variant="secondary">{t("superseded")}</Badge>;
  if (props.status === "published") return null;
  const variant =
    props.status === "decided"
      ? "default"
      : props.status === "rejected"
        ? "destructive"
        : props.status === "withdrawn"
          ? "secondary"
          : "outline";
  return <Badge variant={variant}>{t(`status_${props.status}`)}</Badge>;
}

export function ImpactBadge(props: { impact: Impact | null; pinned?: boolean }) {
  const t = useT(messages);
  if (props.pinned)
    return (
      <Badge className="bg-amber-500 text-white dark:bg-amber-600">
        <Star aria-hidden />
        {t("mustRead")}
      </Badge>
    );
  if (!props.impact) return null;
  return <Badge variant="secondary">{t(`impact_${props.impact}`)}</Badge>;
}

const URL_PATTERN = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

/** Text as written: paragraphs and line breaks kept, web addresses as links. No markup. */
export function PlainText(props: { text: string; className?: string }) {
  const paragraphs = props.text.split(/\n{2,}/).filter((paragraph) => paragraph.trim());
  return (
    <div className={props.className ?? "grid gap-3 text-sm leading-relaxed break-words"}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="whitespace-pre-line">
          {paragraph.split(URL_PATTERN).map((part, partIndex) =>
            partIndex % 2 === 1 ? (
              <a
                key={partIndex}
                href={part}
                target="_blank"
                rel="noreferrer noopener"
                className="text-primary underline underline-offset-4"
              >
                {part}
              </a>
            ) : (
              <Fragment key={partIndex}>{part}</Fragment>
            ),
          )}
        </p>
      ))}
    </div>
  );
}

/** The "no personal data" confirmation every content form asks for. */
export function PersonalDataCheckbox(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  disabled?: boolean;
}) {
  const t = useT(messages);
  const id = useId();
  return (
    <Field orientation="horizontal" data-invalid={props.error ? true : undefined}>
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        aria-invalid={props.error ? true : undefined}
        onCheckedChange={(checked) => props.onChange(checked === true)}
      />
      <FieldContent>
        <FieldLabel htmlFor={id}>{t("personalData")}</FieldLabel>
        <FieldDescription>{t("personalDataHint")}</FieldDescription>
        {props.error ? <FieldError>{props.error}</FieldError> : null}
      </FieldContent>
    </Field>
  );
}

/** A row of label and value on the entry page. */
export function Fact(props: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 break-words">{props.children}</dd>
    </>
  );
}

/** A heading with its section, for the entry and proposal pages. */
export function Section(props: { title: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="grid gap-3" aria-labelledby={props.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={props.id} className="text-base font-semibold">
          {props.title}
        </h2>
        {props.actions ? <div className="flex flex-wrap gap-2">{props.actions}</div> : null}
      </div>
      {props.children}
    </section>
  );
}
