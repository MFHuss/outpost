// Your data (screen 9.10, ADR 0051): queries and mutations over the typed client. The state
// lives in the query cache only, which sign-out clears (auth.ts), so nothing from one
// person's copy stays on screen for the next person on this phone. The download link is
// never cached: it is fetched on a tap and handed straight to the browser.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { api, unwrap } from './api';
import { exportScreen, pollInterval } from './data-export';
import { useSessionStatus } from './session';

export const dataExportKey = ['data-export'] as const;

/** `openedAt` limits the 10-second refresh while a copy is being made to 5 minutes. */
export function useDataExport(openedAt?: number) {
  const signedIn = useSessionStatus() === 'signedIn';
  return useQuery({
    queryKey: dataExportKey,
    queryFn: () => unwrap(api.GET('/v1/me/data-export')),
    enabled: signedIn,
    refetchInterval: (q) =>
      openedAt === undefined
        ? false
        : pollInterval(q.state.data && exportScreen(q.state.data), Date.now() - openedAt),
  });
}

export function useDataExportActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: dataExportKey });
  const request = useMutation({
    mutationFn: (includeAddresses: boolean) =>
      unwrap(api.POST('/v1/me/data-export', { body: { includeAddresses } })),
    onSettled: refresh,
  });
  const download = useMutation({
    // The link works for 60 seconds and comes as an attachment; it is not kept anywhere.
    mutationFn: async (format: 'html' | 'json') => {
      const { url } = await unwrap(api.POST('/v1/me/data-export/download', { body: { format } }));
      await WebBrowser.openBrowserAsync(url);
    },
    onError: refresh,
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/v1/me/data-export')),
    onSettled: refresh,
  });
  return { request, download, remove };
}
