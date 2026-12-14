import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import type { CrmFollowUps, CrmFollowUpChange } from "@hub/shared/api/crm";
import { Button } from "@meldgrove/ui/button";
import { Input } from "@meldgrove/ui/input";
import { Card, CardContent } from "@meldgrove/ui/card";
import { useQuietDay } from "@/app/quiet-mode";
import { OverviewCard } from "@/components/overview-card";
import { TasksSection } from "@/components/tasks-section";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { connectionsQuery } from "./api";
import { crmMessages } from "./crm-messages";

const path = "/connections/crm/follow-ups";
const segments = { contact: "contacts", organization: "organizations", deal: "deals" };
type Item = CrmFollowUps["items"][number];

function FollowUp({
  item,
  origin,
  binding,
  today,
  canWrite,
}: {
  item: Item;
  origin: string;
  binding: string;
  today: string;
  canWrite: boolean;
}) {
  const t = useT(crmMessages);
  const client = useQueryClient();
  const format = useFormatter();
  const [date, setDate] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (dueDate: string | null) => {
      const { entityType, entityId, revision } = item;
      const change: CrmFollowUpChange = { entityType, entityId, revision, dueDate };
      return api.post<void>(path + "/change", { binding, change });
    },
    gcTime: 0,
    onSuccess: (_, day) => {
      toast.success(t(day ? "moved" : "completed"));
      setDate(null);
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError && error.code === "crm_changed" ? t("changed") : errorMessage(error),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ["crm-follow-ups", binding] }),
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-52 break-words">
        <a
          className="block font-medium hover:underline"
          target="_blank"
          rel="noopener noreferrer"
          href={origin + "/" + segments[item.entityType] + "/" + item.entityId}
        >
          {item.action}
          <span className="sr-only"> {t("opens")}</span>
        </a>
        {item.label && <span>{item.label} · </span>}
        <time
          dateTime={item.dueDate}
          className={item.dueDate < today ? "text-destructive" : "text-muted-foreground"}
        >
          {item.dueDate <= today && t(item.dueDate === today ? "today" : "overdue") + " · "}
          {format.date(item.dueDate)}
        </time>
      </div>
      {canWrite &&
        (date !== null ? (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate(date);
            }}
          >
            <Input
              type="date"
              className="w-auto max-w-full"
              aria-label={t("due")}
              value={date}
              required
              onChange={(event) => setDate(event.target.value)}
            />
            <Button size="sm" type="submit" disabled={save.isPending || !date || date === item.dueDate}>
              {t("save")}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => setDate(null)}
            >
              {t("cancel")}
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => setDate(item.dueDate)}
            >
              {t("reschedule")}
            </Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(null)}>
              {t("done")}
            </Button>
          </div>
        ))}
    </li>
  );
}

function useFollowUps(load: boolean) {
  const accounts = useQuery({ ...connectionsQuery, enabled: load, refetchInterval: 60000 });
  const crm = accounts.data?.crm;
  const binding = crm?.binding;
  const origin = crm?.origin;
  const allowed = !!binding && !!origin && !!crm?.followUps && !accounts.isError;
  const query = useQuery({
    queryKey: ["crm-follow-ups", binding],
    queryFn: ({ signal }) => api.post<CrmFollowUps>(path, { binding }, undefined, signal),
    enabled: load && allowed,
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
  });
  return { accounts, query, binding, origin, allowed };
}

/** Observe the panel's existing read. No extra CRM request or details in the agenda. */
export function useNoDueFollowUps() {
  const { accounts, query, allowed } = useFollowUps(false);
  if (!accounts.isSuccess) return false;
  if (!accounts.data.crm?.followUps) return true;
  return allowed && query.isSuccess && query.data.items.every((item) => item.dueDate > query.data.today);
}

// A private panel, outside the agenda that feeds the AI morning brief.
function Panel({ overview }: { overview: boolean }) {
  const t = useT(crmMessages);
  const onlyDue = !!useQuietDay() || overview;
  const { query, binding, origin, allowed } = useFollowUps(true);
  if (!allowed || !binding || !origin || query.isPending) return null;
  const data = query.data;
  const items = data?.items.filter((item) => !onlyDue || item.dueDate <= data.today);
  if (onlyDue && !query.isError && !items?.length) return null;
  const content = query.isError ? (
    <div role="alert">
      {t("problem")}{" "}
      <Button variant="link" onClick={() => void query.refetch()}>
        {t("retry")}
      </Button>
    </div>
  ) : data && items?.length ? (
    <ul className="divide-y text-sm">
      {items.map((item) => (
        <FollowUp
          key={item.revision}
          item={item}
          binding={binding}
          origin={origin}
          canWrite={data.canWrite}
          today={data.today}
        />
      ))}
    </ul>
  ) : (
    <p className="text-muted-foreground text-sm">{t("none")}</p>
  );
  return overview ? (
    <OverviewCard
      id="crm-follow-ups"
      icon={<CalendarCheck />}
      title={t("followUps")}
      hint={t("overviewHint")}
    >
      {content}
    </OverviewCard>
  ) : (
    <TasksSection title={t("followUps")}>
      <Card>
        <CardContent>{content}</CardContent>
      </Card>
    </TasksSection>
  );
}

export function CrmTasks() {
  return <Panel overview={false} />;
}
export function DueCrmTasks() {
  return <Panel overview />;
}
