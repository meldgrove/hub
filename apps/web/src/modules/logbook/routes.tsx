import { useCallback } from "react";
import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { timelineQuerySchema, type TimelineQuery } from "@hub/shared/api/logbook";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireRole } from "@/routes/app";
import { code, lazyComponent } from "@/lib/lazy";
import { entryQuery, timelineQuery } from "./api";

// Every page loads on demand, in its own file (`lib/lazy.ts`).
const TimelinePage = lazyComponent(() => import("./timeline-page"), "TimelinePage");
const NewEntryPage = lazyComponent(() => import("./log-form"), "NewEntryPage");
const EditEntryPage = lazyComponent(() => import("./log-form"), "EditEntryPage");
const NewProposalPage = lazyComponent(() => import("./proposal-form"), "NewProposalPage");
const EntryPage = lazyComponent(() => import("./entry-page"), "EntryPage");
const HistoryPage = lazyComponent(() => import("./history-page"), "HistoryPage");
const DecidePage = lazyComponent(() => import("./decide-page"), "DecidePage");
const LogbookAdminPage = lazyComponent(() => import("./admin-page"), "LogbookAdminPage");

const shape = timelineQuerySchema.shape;

/** Every Logbook page: "not found" while the Logbook is turned off. */
const logbookRoute = moduleRoute("logbook");

const timelineRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook",
  // A bad value in the address drops that filter instead of failing the page.
  validateSearch: z.object({
    q: shape.q.catch(undefined),
    type: shape.type.catch(undefined),
    status: shape.status.catch(undefined),
    impact: shape.impact.catch(undefined),
    reversibility: shape.reversibility.catch(undefined),
    how: shape.how.catch(undefined),
    team: shape.team.catch(undefined),
    affected: shape.affected.catch(undefined),
    tag: shape.tag.catch(undefined),
    person: shape.person.catch(undefined),
    from: shape.from.catch(undefined),
    to: shape.to.catch(undefined),
    page: shape.page.catch(undefined),
  }),
  beforeLoad: async ({ context, search, preload }) => {
    await requireRole("member")({ context });
    // Reads the entries while the page's code loads (never on hover, see `lib/lazy.ts`).
    if (!preload) void context.queryClient.prefetchQuery(timelineQuery(search));
  },
  loader: code(TimelinePage),
  component: function TimelineRoute() {
    const query = timelineRoute.useSearch();
    const navigate = timelineRoute.useNavigate();
    const onQuery = useCallback(
      (next: TimelineQuery) => void navigate({ search: next, replace: true }),
      [navigate],
    );
    return <TimelinePage query={query} onQuery={onQuery} />;
  },
});

const newEntryRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/new",
  beforeLoad: requireRole("member"),
  // Other modules open the form filled in, e.g. a decision from a meeting log.
  validateSearch: z.object({
    type: z.enum(["update", "learning", "decision"]).optional().catch(undefined),
    title: z.string().max(200).optional().catch(undefined),
    decision: z.string().max(5_000).optional().catch(undefined),
    link: z
      .url({ protocol: /^https?$/ })
      .optional()
      .catch(undefined),
  }),
  loader: code(NewEntryPage),
  component: function NewEntryRoute() {
    const { type, title, decision, link } = newEntryRoute.useSearch();
    return <NewEntryPage type={type} prefill={{ title, decision, link }} />;
  },
});

const proposeRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/propose",
  beforeLoad: requireRole("member"),
  loader: code(NewProposalPage),
  component: NewProposalPage,
});

/** The Logbook's tasks are on My tasks now. */
const tasksRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/tasks",
  beforeLoad: () => {
    throw redirect({ to: "/tasks", replace: true });
  },
});

const entryRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/$ref",
  beforeLoad: async ({ context, params, preload }) => {
    await requireRole("member")({ context });
    if (!preload) void context.queryClient.prefetchQuery(entryQuery(params.ref));
  },
  loader: code(EntryPage),
  component: function EntryRoute() {
    const { ref } = entryRoute.useParams();
    return <EntryPage key={ref} entryRef={ref} />;
  },
});

const editRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/$ref/edit",
  beforeLoad: requireRole("member"),
  loader: code(EditEntryPage),
  component: function EditRoute() {
    const { ref } = editRoute.useParams();
    return <EditEntryPage key={ref} entryRef={ref} />;
  },
});

const historyRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/$ref/history",
  beforeLoad: requireRole("member"),
  loader: code(HistoryPage),
  component: function HistoryRoute() {
    const { ref } = historyRoute.useParams();
    return <HistoryPage key={ref} entryRef={ref} />;
  },
});

const decideRoute = createRoute({
  getParentRoute: () => logbookRoute,
  path: "/logbook/$ref/decide",
  beforeLoad: requireRole("member"),
  loader: code(DecidePage),
  component: function DecideRoute() {
    const { ref } = decideRoute.useParams();
    return <DecidePage key={ref} entryRef={ref} />;
  },
});

/** Administration → Logbook settings: "not found" while the Logbook is turned off. */
const logbookAdminRoute = adminModuleRoute("logbook");

const settingsRoute = createRoute({
  getParentRoute: () => logbookAdminRoute,
  path: "/admin/logbook",
  loader: code(LogbookAdminPage),
  component: LogbookAdminPage,
});

export const routes: AnyRoute[] = [
  logbookRoute.addChildren([
    timelineRoute,
    newEntryRoute,
    proposeRoute,
    tasksRoute,
    entryRoute,
    editRoute,
    historyRoute,
    decideRoute,
  ]),
];

export const adminRoutes: AnyRoute[] = [logbookAdminRoute.addChildren([settingsRoute])];
