import { useState } from "react";
import { Activity, Search } from "lucide-react";
import type { ActivityEntry } from "@hub/shared/api/agents";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Badge } from "@/ui/components/badge";
import { Card } from "@/ui/components/card";
import { Input } from "@/ui/components/input";
import { Page, PageHeader } from "@/ui/components/page";
import { Pager } from "@/ui/components/pager";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/components/table";
import { useDebounced } from "@/hooks/use-debounced";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useActivity } from "./api";
import { activityMessages as messages } from "./messages";

const PAGE_SIZE = 50;
const ACTIONS = [
  "search",
  "fetch",
  "find_people",
  "find_crm_contacts",
  "list_projects",
  "get_project",
  "list_tasks",
  "get_task",
  "create_task",
  "update_task",
  "add_comment",
] as const;

function EntryRow({ entry }: { entry: ActivityEntry }) {
  const t = useT(messages);
  const format = useFormatter();
  const action = ACTIONS.find((known) => known === entry.action);
  return (
    <TableRow>
      <TableCell className="align-top whitespace-nowrap">
        <time dateTime={entry.createdAt} title={format.relative(entry.createdAt)}>
          {format.dateTime(entry.createdAt)}
        </time>
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        <div className="font-medium break-words">{entry.actor}</div>
        <div className="text-muted-foreground text-xs">
          {entry.channel === "bot" ? t("bot") : entry.client}
        </div>
      </TableCell>
      <TableCell className="min-w-64 align-top whitespace-normal">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{action ? t(action) : entry.action}</Badge>
          {entry.query ? <span className="break-words">{entry.query}</span> : null}
        </div>
      </TableCell>
      <TableCell className="align-top">
        {entry.results === null ? (
          <Badge variant="destructive">{t("failed")}</Badge>
        ) : (
          format.number(entry.results)
        )}
        <div className="text-muted-foreground text-xs">{format.number(entry.ms)} ms</div>
      </TableCell>
    </TableRow>
  );
}

/** Administration → AI activity: what AI apps and bots asked, never what they got. */
export function ActivityPage() {
  const t = useT(messages);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const activity = useActivity(q, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const days = activity.data?.days;
  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={
          <>
            {t("description")}
            {days ? ` ${t("kept", { count: days })}` : null}
          </>
        }
      />
      {days === 0 ? (
        <Alert>
          <AlertDescription>{t("off")}</AlertDescription>
        </Alert>
      ) : null}
      <div className="relative max-w-sm">
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          aria-hidden
        />
        <Input
          type="search"
          value={query}
          maxLength={100}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
          placeholder={t("find")}
          aria-label={t("find")}
          className="pl-8"
        />
      </div>
      {activity.isLoading ? (
        <LoadingState />
      ) : activity.isError || !activity.data ? (
        <ErrorState error={activity.error} onRetry={() => void activity.refetch()} />
      ) : activity.data.items.length === 0 ? (
        <EmptyState
          icon={<Activity />}
          title={q ? t("noMatch", { q }) : t("empty")}
          description={q ? undefined : t("emptyHint")}
        />
      ) : (
        <>
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("colWhen")}</TableHead>
                  <TableHead>{t("colWho")}</TableHead>
                  <TableHead>{t("colAsked")}</TableHead>
                  <TableHead>{t("colResults")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.data.items.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <Pager page={page} pageSize={PAGE_SIZE} total={activity.data.total} onPage={setPage} />
        </>
      )}
    </Page>
  );
}
