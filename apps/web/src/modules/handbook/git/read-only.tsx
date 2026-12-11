import { Link } from "@tanstack/react-router";
import { Archive, FolderGit2 } from "lucide-react";
import { Button } from "@/ui/components/button";
import { Page as PageLayout } from "@/ui/components/page";
import { EmptyState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { messages } from "./messages";

/**
 * In place of an editor, for a space nobody changes in the Hub: one from
 * GitHub, or an archived one (links and typed addresses still lead here).
 */
export function ReadOnlySpace(props: { space: string; fromGitHub: boolean }) {
  const t = useT(messages);
  return (
    <PageLayout>
      <EmptyState
        icon={props.fromGitHub ? <FolderGit2 /> : <Archive />}
        title={props.fromGitHub ? t("readOnlyTitle") : t("archivedTitle")}
        description={props.fromGitHub ? t("readOnlyText") : t("archivedText")}
        action={
          <Button variant="outline" asChild>
            <Link to="/handbook/$space" params={{ space: props.space }}>
              {t("backToSpace")}
            </Link>
          </Button>
        }
      />
    </PageLayout>
  );
}
