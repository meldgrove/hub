import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { Space } from "@hub/shared/api/handbook/spaces";
import { hasRole } from "@hub/shared/roles";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { RepositoryLink, Skipped, SyncNowButton, SyncStatus } from "./git-notice";
import { messages } from "./messages";
import { rulesText } from "./rules";

/**
 * The repository of a space from GitHub in its settings: where its pages
 * come from and the sync. Owners ask for a sync; only superadmins change the
 * repository, folder and filters (Administration → Handbook spaces).
 */
export function GitSourceCard({ space }: { space: Space }) {
  const t = useT(messages);
  const me = useMe();
  const source = space.git;
  if (!source) return null;
  const rows: { label: string; value: ReactNode }[] = [
    { label: t("repository"), value: <RepositoryLink source={source} /> },
    {
      label: t("folderLabel"),
      value: source.directory ? <code>{source.directory}</code> : t("wholeRepository"),
    },
    { label: t("include"), value: source.include.length ? rulesText(source.include) : t("noInclude") },
    { label: t("exclude"), value: source.exclude.length ? rulesText(source.exclude) : t("noExclude") },
    {
      label: t("syncLabel"),
      value: (
        <div className="space-y-1">
          <SyncStatus source={source} />
          <Skipped source={source} />
        </div>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("readOnlyTitle")}</CardTitle>
        <CardDescription>{t("readOnlyText")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="min-w-0 break-words">{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          {space.abilities.manage && !space.archived ? <SyncNowButton slug={space.slug} /> : null}
          {hasRole(me.role, "superadmin") ? (
            <Link to="/admin/handbook" className="text-muted-foreground text-sm underline underline-offset-4">
              {t("changeInAdmin")}
            </Link>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
