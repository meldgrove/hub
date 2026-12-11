import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FolderClosed, FolderGit2, GitPullRequestArrow, Plus, Tags } from "lucide-react";
import { hasRole } from "@hub/shared/roles";
import type { ChangeSetSummary } from "@hub/shared/api/handbook/changes";
import { Page as PageLayout, PageHeader } from "@/ui/components/page";
import { changeSetListQuery, spacesQuery } from "../page/queries";
import { RecentChanges } from "../page/recent-changes";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { useMe } from "@/hooks/use-me";
import { useFormatter } from "@/lib/format";
import { useT } from "@/i18n";
import { messages } from "./messages";

function ChangeSetList({ items, empty }: { items: ChangeSetSummary[]; empty: string }) {
  const t = useT(messages);
  const format = useFormatter();
  if (items.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="divide-y">
      {items.map((changeSet) => (
        <li key={changeSet.id} className="py-2.5">
          <Link
            to="/handbook/changes/$number"
            params={{ number: String(changeSet.number) }}
            className="font-medium underline-offset-4 hover:underline"
          >
            #{changeSet.number} {changeSet.title}
          </Link>
          <p className="text-muted-foreground text-xs">
            {changeSet.space.name} · {changeSet.status === "in_review" ? t("inReview") : t("open")} ·{" "}
            {changeSet.clientName
              ? t("byVia", { name: changeSet.author?.name ?? "", client: changeSet.clientName })
              : (changeSet.author?.name ?? "")}{" "}
            · {format.relative(changeSet.updatedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The start page: spaces, what changed, and change sets waiting for the person. */
export function HomePage() {
  const t = useT(messages);
  const me = useMe();
  const isAdmin = hasRole(me.role, "admin");
  const spaces = useQuery(spacesQuery);
  const inReview = useQuery(changeSetListQuery({ status: "in_review" }));
  const mine = useQuery(changeSetListQuery({ mine: true }));
  // Owners and editors review the change sets of their spaces (not archived ones or those from GitHub).
  const editable = new Set(
    (spaces.data?.items ?? [])
      .filter((space) => space.myRole && !space.archived && space.source === "pages")
      .map((space) => space.slug),
  );
  const waiting = (inReview.data?.items ?? []).filter((item) => editable.has(item.space.slug));

  return (
    <PageLayout>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/handbook/changes">
                <GitPullRequestArrow />
                {t("changeSets")}
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/handbook/tags">
                <Tags />
                {t("tags")}
              </Link>
            </Button>
            {isAdmin ? (
              <Button variant="outline" asChild>
                <Link to="/admin/handbook">
                  <Plus />
                  {t("createSpace")}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label={t("spaces")} className="min-w-0">
          {spaces.isPending ? (
            <LoadingState />
          ) : spaces.error ? (
            <ErrorState error={spaces.error} onRetry={() => void spaces.refetch()} />
          ) : spaces.data.items.length === 0 ? (
            <EmptyState
              icon={<FolderClosed />}
              title={t("noSpaces")}
              description={isAdmin ? t("noSpacesAdmin") : t("noSpacesReader")}
            />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {spaces.data.items.map((space) => (
                <li key={space.id}>
                  <Link
                    to="/handbook/$space"
                    params={{ space: space.slug }}
                    className="block h-full rounded-xl focus-visible:outline-2"
                  >
                    <Card className="hover:bg-accent/50 h-full transition-colors">
                      <CardHeader>
                        <CardTitle className="flex flex-wrap items-center gap-2">
                          <span className="truncate">{space.name}</span>
                          {space.myRole ? (
                            <Badge variant="secondary">
                              {space.myRole === "owner" ? t("owner") : t("editor")}
                            </Badge>
                          ) : null}
                          {space.archived ? <Badge variant="outline">{t("archived")}</Badge> : null}
                          {space.source === "git" ? (
                            <Badge variant="outline">
                              <FolderGit2 aria-hidden />
                              {t("fromGitHub")}
                            </Badge>
                          ) : null}
                        </CardTitle>
                        {space.description ? (
                          <CardDescription className="line-clamp-3">{space.description}</CardDescription>
                        ) : null}
                        <p className="text-muted-foreground text-xs">
                          {t("pages", { count: space.pageCount })}
                        </p>
                      </CardHeader>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <aside className="flex min-w-0 flex-col gap-6">
          {waiting.length > 0 || editable.size > 0 ? (
            <section aria-labelledby="home-waiting">
              <h2 id="home-waiting" className="mb-1 text-lg font-semibold">
                {t("waiting")}
              </h2>
              {inReview.isPending ? (
                <LoadingState />
              ) : (
                <ChangeSetList items={waiting} empty={t("noneWaiting")} />
              )}
            </section>
          ) : null}
          <section aria-labelledby="home-mine">
            <h2 id="home-mine" className="mb-1 text-lg font-semibold">
              {t("mine")}
            </h2>
            {mine.isPending ? (
              <LoadingState />
            ) : (
              <ChangeSetList items={mine.data?.items ?? []} empty={t("noneMine")} />
            )}
            <Link
              to="/handbook/changes"
              className="text-muted-foreground mt-2 inline-block text-sm underline underline-offset-4"
            >
              {t("allChanges")}
            </Link>
          </section>
          <section aria-labelledby="home-recent">
            <h2 id="home-recent" className="mb-1 text-lg font-semibold">
              {t("recent")}
            </h2>
            <RecentChanges limit={12} showSpace />
          </section>
        </aside>
      </div>
    </PageLayout>
  );
}
