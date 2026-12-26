import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
    mutations: { retry: false },
  },
});

/**
 * The first error of reads that have nothing to show. A page shows its error
 * screen for this one only: when reading again fails (the Hub restarts, the
 * network is gone), the data stays, and with it the form someone types in.
 */
export function loadError(...queries: { data: unknown; error: Error | null }[]): Error | null {
  return queries.find((query) => query.data === undefined && query.error)?.error ?? null;
}

/**
 * When /me answers with someone else (they signed in in another tab), the
 * data cached for the previous person goes: every other query starts over.
 */
export function forgetPreviousPerson(client: QueryClient) {
  let person: string | undefined;
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.query.queryKey[0] !== "me") return;
    const id = (event.query.state.data as { id?: string } | undefined)?.id;
    if (!id) return;
    if (person !== undefined && id !== person) {
      void client.resetQueries({ predicate: (query) => query.queryKey[0] !== "me" });
    }
    person = id;
  });
}

// Clearing the cache can refetch /me. Its 401 must not start a sign-in
// while the browser is still waiting for the provider to sign out.
export let signingOut = false;

export function clearForSignOut() {
  signingOut = true;
  queryClient.clear();
}
