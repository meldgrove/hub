import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { watchSession } from "@/app/session-ended";
import { forgetPreviousPerson, queryClient } from "@/lib/query";
import { reportCaughtError, startErrorReporting } from "@/lib/error-reporting";
import { ThemeProvider } from "@/lib/theme";
import { router } from "@/router";
import "./styles.css";

void startErrorReporting(() => router.state.matches.at(-1)?.fullPath);
forgetPreviousPerson(queryClient);
watchSession(queryClient, router);

createRoot(document.getElementById("root")!, {
  // Errors that an error screen caught never reach window.onerror. Log them as
  // React does by default, and report them.
  onCaughtError: (error) => {
    console.error(error); // eslint-disable-line no-console
    reportCaughtError(error);
  },
}).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
