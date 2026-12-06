import 'server-only';
import { errorCode, serverApi } from '@/lib/api';

/**
 * Everything screens 1.8 and 9.2 need. `unavailable` means the API can't
 * encrypt or decrypt right now (503 feature_unavailable), so nothing is shown
 * as saved and nothing can be saved.
 */
export async function loadPrivateInterests() {
  const api = await serverApi();
  const [tags, current] = await Promise.all([
    api.GET('/v1/tags'),
    api.GET('/v1/me/private-interests'),
  ]);
  const unavailable =
    errorCode(current.error) === 'feature_unavailable' || current.response.status === 503;
  return {
    tags: (tags.data ?? []).filter((tag) => tag.isSensitive),
    current: current.data ?? null,
    unavailable,
    failed: !current.data && !unavailable,
  };
}
