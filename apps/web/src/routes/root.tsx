import { useEffect } from "react";
import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "@meldgrove/ui/sonner";
import { Button } from "@meldgrove/ui/button";
import { EmptyState } from "@meldgrove/ui/states";
import { common } from "@/i18n/common";
import { browserLocale, UIProvider, useT } from "@/i18n";
import { CalmSessionProvider } from "@/app/calm-mode";
import { SessionEndedCover, useSessionEnded } from "@/app/session-ended";
import { UnsavedInputGuard } from "@/app/unsaved-input";
import { useLoadedMe } from "@/hooks/use-me";
import type { WebModule } from "@/app/modules";

/** `modules`: every module, for pages that load the code of their parts (`loadParts`). */
export type RouterContext = { queryClient: QueryClient; modules: readonly WebModule[] };

function NotFound() {
  const t = useT(common);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <EmptyState
        title={t("notFound")}
        description={t("notFoundText")}
        action={
          <Button asChild variant="outline">
            <Link to="/">{t("back")}</Link>
          </Button>
        }
      />
    </div>
  );
}

/** Every page in the person's language (My settings); before sign-in, the browser's. */
function Root() {
  const me = useLoadedMe();
  const locale = me?.locale ?? browserLocale();
  const sessionEnded = useSessionEnded();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return (
    <UIProvider locale={locale}>
      <CalmSessionProvider key={me?.id} personId={me?.id}>
        <Outlet />
      </CalmSessionProvider>
      <UnsavedInputGuard hold={sessionEnded} />
      <SessionEndedCover />
      {/* Above the sticky save bars of forms, so a toast never covers Save. */}
      <Toaster richColors closeButton offset={{ bottom: 80 }} mobileOffset={{ bottom: 80 }} />
    </UIProvider>
  );
}

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFound,
});
