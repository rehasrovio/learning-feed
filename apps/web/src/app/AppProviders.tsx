import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { UnauthenticatedError, type SignInReason } from '../data/request-errors.js';
import { ServicesProvider, type AppServices } from './services.js';

/**
 * How long fetched data counts as fresh. Today's batch changes at most once a day, so a
 * minute avoids refetching on every tab switch while still picking up a new day promptly.
 */
const STALE_TIME_MS = 60_000;

/** TanStack Query's own default number of retries for a failed query. */
const DEFAULT_QUERY_RETRIES = 3;

export interface QueryClientOptions {
  /** Called when any query or mutation finds the session gone (`UnauthenticatedError`). */
  onUnauthenticated?: (reason: SignInReason) => void;
}

export function createQueryClient({ onUnauthenticated }: QueryClientOptions = {}): QueryClient {
  const reportLostSession = (error: Error): void => {
    if (error instanceof UnauthenticatedError) onUnauthenticated?.(error.reason);
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError: reportLostSession }),
    mutationCache: new MutationCache({ onError: reportLostSession }),
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        refetchOnWindowFocus: true,
        // Retrying cannot bring a session back; any other failure gets the default retries.
        retry: (failureCount, error) =>
          !(error instanceof UnauthenticatedError) && failureCount < DEFAULT_QUERY_RETRIES,
      },
    },
  });
}

export function AppProviders({
  services,
  queryClient,
  children,
}: {
  services: AppServices;
  queryClient: QueryClient;
  children: ReactNode;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <ServicesProvider services={services}>{children}</ServicesProvider>
    </QueryClientProvider>
  );
}
