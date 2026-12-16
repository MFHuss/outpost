import { NextResponse, type NextRequest } from 'next/server';
import { containsLink } from '@outpost/validation';
import { errorCode } from '@/lib/api';
import { env } from '@/lib/env';
import { publicApi, VENUE_TOKEN } from '@/lib/public-api';
import { rejectCrossOrigin } from '@/lib/route-guard';
import { pickError, readSubmit, type VenueLinkDone } from '@/lib/venue-link';

const NOTE_MAX = 280;

/**
 * The venue's answer, withdrawal or flag (ADR 0049), from a plain form post, so
 * it works without JavaScript and across a deploy. Only a post changes anything;
 * opening the page never does. Sends no session: the link is the credential.
 * Answers 303 back to the page, with `?e=` or `?done=` from a fixed list.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  const { token } = await ctx.params;
  const page = (query?: string) => {
    // Built only from a token of the right shape; anything else goes to one plain page.
    const path = VENUE_TOKEN.test(token) ? `/venue/answer/${token}` : '/venue/answer/not-valid';
    return NextResponse.redirect(new URL(query ? `${path}?${query}` : path, env().APP_URL), 303);
  };
  if (!VENUE_TOKEN.test(token)) return page();

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return page('e=generic');
  }
  const submit = readSubmit(form);
  if (!submit) return page('e=generic');
  if ('note' in submit && submit.note) {
    if (submit.note.length > NOTE_MAX) return page('e=note_too_long');
    if (containsLink(submit.note)) return page('e=note_has_link');
  }

  const api = await publicApi();
  let result: { error?: unknown; response: Response };
  let done: VenueLinkDone;
  try {
    if (submit.op === 'answer') {
      const { answer, reason, note } = submit;
      result = await api.POST('/v1/venue-links/answer', {
        body: { token, answer, reason, note },
      });
      done = 'answered';
    } else if (submit.op === 'withdraw') {
      result = await api.POST('/v1/venue-links/withdraw', {
        body: { token, note: submit.note },
      });
      done = 'withdrawn';
    } else {
      result = await api.POST('/v1/venue-links/flag', { body: { token, kind: submit.kind } });
      done = submit.kind;
    }
  } catch {
    // The API is unreachable. Nothing is logged here: the path holds the link.
    return page('e=generic');
  }

  const { response, error } = result;
  if (response.ok) return page(`done=${done}`);
  if (response.status === 429) return page('e=slow_down');
  // A 404 is a link that doesn't work: the page shows that on its own.
  if (response.status === 404) return page();
  const code = pickError(errorCode(error));
  return page(`e=${code ?? 'generic'}`);
}
