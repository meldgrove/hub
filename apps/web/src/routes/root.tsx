import { useEffect } from "react";
import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "@/ui/components/sonner";
import { Button } from "@/ui/components/button";
import { EmptyState } from "@/ui/components/states";
import { common } from "@/i18n/common";
import { UIProvider, useT } from "@/i18n";
import { useAppLocale } from "@/hooks/use-me";

export type RouterContext = { queryClient: QueryClient };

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
  const locale = useAppLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return (
    <UIProvider locale={locale}>
      <Outlet />
      {/* Above the sticky save bars of forms, so a toast never covers Save. */}
      <Toaster richColors closeButton offset={{ bottom: 80 }} mobileOffset={{ bottom: 80 }} />
    </UIProvider>
  );
}

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFound,
});
