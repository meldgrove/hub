import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { usePageCrumbs } from "@/app/page-crumbs";
import { useT } from "@/i18n";
import { messages as changeMessages } from "./changes/messages";
import { handbookCrumbs, placeOf } from "./navigation";
import { pageByPathQuery, pageQuery, spaceQuery } from "./page/queries";
import { messages as pageMessages } from "./pages/messages";
import { messages as spaceMessages } from "./spaces/messages";
import { messages as tagMessages } from "./tags/messages";

/**
 * The data of the current path that its breadcrumbs name: the space, and
 * the page of a page or its history. The pages load the same queries, so
 * this asks for nothing more.
 */
function usePlaceData(pathname: string) {
  const place = placeOf(pathname);
  const spaceSlug = place?.kind === "space" || place?.kind === "page" ? place.space : "";
  const space = useQuery({ ...spaceQuery(spaceSlug), enabled: spaceSlug !== "" }).data;
  const byPath = useQuery({
    ...pageByPathQuery(place?.kind === "page" ? place.space : "", place?.kind === "page" ? place.path : ""),
    enabled: place?.kind === "page",
  }).data;
  const byId = useQuery({
    ...pageQuery(place?.kind === "history" ? place.pageId : ""),
    enabled: place?.kind === "history",
  }).data;
  return { space, page: place?.kind === "page" ? byPath : byId };
}

/** Names the space and the pages above the current one in the frame's breadcrumbs; shows nothing itself. */
export function HandbookCrumbs() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const tChanges = useT(changeMessages);
  const tPage = useT(pageMessages);
  const tSpace = useT(spaceMessages);
  const tTags = useT(tagMessages);
  const place = usePlaceData(pathname);
  const crumbs = handbookCrumbs(pathname, {
    labels: {
      changes: tChanges("title"),
      tags: tTags("tagsTitle"),
      spaceScreens: { settings: tSpace("settings"), trash: tSpace("trash") },
      history: tPage("history"),
      revision: (number) => tPage("revision", { number }),
    },
    space: place.space,
    page: place.page,
  });
  usePageCrumbs(pathname, crumbs);
  return null;
}
