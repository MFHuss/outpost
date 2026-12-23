import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Schemas } from '@outpost/api-client';
import { api, errorCode, unwrap } from './api';
import { acceptBody, type PolicyAsk } from './policies';
import { keys } from './queries';

const recordKey = ['policies'] as const;

/** What this person agreed to and when. Asked for only once something is published. */
export function usePolicyRecord(enabled: boolean) {
  return useQuery({
    queryKey: recordKey,
    queryFn: () => unwrap(api.GET('/v1/me/policies')),
    enabled,
  });
}

/** Records agreement to exactly the versions on screen. Repeats are harmless (ADR 0052). */
export function useAcceptPolicies() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (asks: readonly PolicyAsk[]) =>
      unwrap(api.POST('/v1/me/policies', { body: { accept: acceptBody(asks) } })),
    onSuccess: async (record) => {
      // A read that started before the answer must not bring the question back.
      await qc.cancelQueries({ queryKey: keys.me });
      qc.setQueryData<Schemas['MeDto']>(keys.me, (me) => me && { ...me, policies: record.current });
      qc.setQueryData(recordKey, record);
    },
    // Published while they were reading, or the account was suspended: read it again.
    onError: (e) => {
      if (errorCode(e)) void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}
