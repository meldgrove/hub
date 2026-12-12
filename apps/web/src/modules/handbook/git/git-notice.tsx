import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FolderGit2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { knownSkipCode, type GitSource } from "@hub/shared/api/handbook/git";
import { Button } from "@meldgrove/ui/button";
import { Spinner } from "@meldgrove/ui/spinner";
import { useFormatter } from "@/lib/format";
import { useT } from "@/i18n";
import { cn } from "@meldgrove/ui/utils";
import { errorMessage } from "../api";
import { useSyncSpace } from "./api";
import { messages, SKIP_REASONS, SYNC_ERRORS } from "./messages";
import { syncStateOf } from "./rules";

/** The repository, as a link to it on GitHub. */
export function RepositoryLink({ source, className }: { source: GitSource; className?: string }) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noreferrer"
      className={cn("font-mono font-medium underline underline-offset-4", className)}
    >
      {source.repository}
    </a>
  );
}

/**
 * The state of the sync in one line: the last sync and its commit, a sync
 * that is due, or why the last one failed (only those who manage the space
 * get the error).
 */
export function SyncStatus({ source, className }: { source: GitSource; className?: string }) {
  const t = useT(messages);
  const format = useFormatter();
  const state = syncStateOf(source);
  const last = (checkedAt: string | null, key: "lastSync" | "lastTry") =>
    checkedAt ? (
      <time dateTime={checkedAt} title={format.dateTime(checkedAt)}>
        {t(key, { time: format.relative(checkedAt) })}
      </time>
    ) : null;
  const parts =
    state.kind === "failed"
      ? [last(state.checkedAt, "lastTry"), state.pending ? t("syncDue") : null]
      : state.kind === "first"
        ? [state.pending ? t("firstSync") : t("notSynced")]
        : [
            last(state.checkedAt, "lastSync"),
            <span key="commit" className="font-mono">
              {t("commit", { commit: state.commit })}
            </span>,
            state.pending ? t("syncDue") : null,
          ];
  const shown = parts.filter((part) => part !== null);
  return (
    <span className={cn("flex flex-col gap-0.5", className)}>
      {state.kind === "failed" ? (
        <span className="text-destructive">
          {t("syncFailed", {
            error: t(SYNC_ERRORS[state.code], {
              repository: state.details.repository ?? source.repository,
              status: state.details.status ?? "",
            }),
          })}
        </span>
      ) : null}
      {shown.length > 0 ? (
        <span className="text-muted-foreground">
          {shown.map((part, index) => (
            <span key={index}>
              {index > 0 ? " · " : null}
              {part}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** Asks for a sync now (the space's owners and admins). */
export function SyncNowButton({
  slug,
  variant = "outline",
}: {
  slug: string;
  variant?: "outline" | "ghost" | "secondary";
}) {
  const t = useT(messages);
  const sync = useSyncSpace();
  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      disabled={sync.isPending}
      onClick={() =>
        sync.mutate(slug, {
          onSuccess: () => toast.success(t("syncRequested")),
          onError: (error) => toast.error(errorMessage(error)),
        })
      }
    >
      {sync.isPending ? <Spinner /> : <RefreshCw />}
      {t("syncNow")}
    </Button>
  );
}

/** Files the last sync could not take as pages, and why (those who manage the space). */
export function Skipped({ source }: { source: GitSource }) {
  const t = useT(messages);
  const format = useFormatter();
  const skipped = source.skipped ?? [];
  // Said from the code in the person's language; stored before codes, as it was stored (English).
  const reason = (item: (typeof skipped)[number]) => {
    const code = knownSkipCode(item.code);
    if (!code) return item.reason;
    return t(SKIP_REASONS[code], {
      file: item.details?.file ?? "",
      limit: item.details?.limit === undefined ? "" : format.number(item.details.limit),
      problem: item.reason,
    });
  };
  if (skipped.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("skipped", { count: skipped.length })}</summary>
      <ul className="mt-1 space-y-0.5 pl-4">
        {skipped.map((item) => (
          <li key={item.file} className="break-words">
            <code className="text-xs">{item.file}</code>: {reason(item)}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The notice of a space from GitHub, on the space and its pages: where its
 * pages come from and change, the last sync, and "Sync now" for those who
 * manage the space (archived spaces do not sync).
 */
export function GitSourceNotice(props: {
  slug: string;
  source: GitSource;
  manage: boolean;
  archived: boolean;
}) {
  const t = useT(messages);
  return (
    <div
      role="note"
      className="bg-muted/40 flex flex-col gap-2 rounded-xl border px-3.5 py-2.5 text-sm sm:flex-row sm:items-start"
    >
      <FolderGit2 aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p>
          {t("comesFrom")} <RepositoryLink source={props.source} />. {t("changeThere")}
        </p>
        <SyncStatus source={props.source} />
        {props.manage ? <Skipped source={props.source} /> : null}
      </div>
      {props.manage && !props.archived ? <SyncNowButton slug={props.slug} /> : null}
    </div>
  );
}

/** Once a sync changed pages, the space's tree, its pages and recent changes load again. */
export function useFollowSync(slug: string, source: GitSource | null | undefined) {
  const client = useQueryClient();
  const syncedAt = source?.syncedAt ?? null;
  const seen = useRef(syncedAt);
  useEffect(() => {
    if (seen.current === syncedAt) return;
    seen.current = syncedAt;
    void client.invalidateQueries({ queryKey: ["handbook", "space", slug, "tree"] });
    void client.invalidateQueries({ queryKey: ["handbook", "page-by-path", slug] });
    void client.invalidateQueries({ queryKey: ["handbook", "recent"] });
  }, [client, slug, syncedAt]);
}
