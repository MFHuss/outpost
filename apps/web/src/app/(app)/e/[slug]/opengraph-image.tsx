import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { tokens } from '@outpost/design-tokens';
import { t } from '@outpost/i18n';
import { isJoinableNow } from '@/lib/event-status';
import { eventDay, eventTimes } from '@/lib/format';
import { shortMoney } from '@/lib/money';
import { publicApi } from '@/lib/public-api';

export const alt = 'Event details on Outpost';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const role = (name: string) => (tokens.role as Record<string, string>)[name]!;

const COLUMN = { display: 'flex', flexDirection: 'column', gap: 20 } as const;

/** The app's own faces (SIL Open Font License, beside the files). next/og's default is Geist. */
const font = (file: string) => readFile(join(process.cwd(), 'assets/og-fonts', file));

/**
 * Always read as a signed-out visitor, whoever asks for the picture, and without the invite: it
 * is made to be copied into chats. So a private event has no details here, and a hidden place
 * is not in the answer at all.
 */
async function publicEvent(slug: string) {
  try {
    const api = await publicApi();
    const { data } = await api.GET('/v1/events/by-slug/{slug}', { params: { path: { slug } } });
    return data ?? null;
  } catch {
    // A failed read gets the plain brand card, as a private event does: never a broken image.
    return null;
  }
}

/**
 * The link card WhatsApp and iMessage show (screen 4.11). Chat apps keep the picture, so it says
 * nothing that goes out of date by itself, such as how many people are in.
 */
export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [event, regular, bold, wordmark] = await Promise.all([
    publicEvent(slug),
    font('AtkinsonHyperlegibleNext_400Regular.ttf'),
    font('AtkinsonHyperlegibleNext_700Bold.ttf'),
    font('Outfit_600SemiBold.ttf'),
  ]);
  const price =
    event && isJoinableNow(event)
      ? event.price
        ? t('pay.allIn', { amount: shortMoney(event.price.allInCents, event.price.currency) })
        : t('event.free')
      : null;

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: role('canvas'),
        color: role('text'),
        fontFamily: 'Atkinson',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          height: 112,
          padding: '0 64px',
          background: role('surface-raised'),
          borderBottom: `2px solid ${role('border')}`,
        }}
      >
        <svg width="56" height="56" viewBox="0 0 32 32" fill="none">
          <rect x="14.5" y="6" width="3" height="23" rx="1.5" fill={role('text')} />
          <path d="M6 8h17l4 4-4 4H6z" fill={role('brand')} />
          <path d="M26 17H9l-4 3.5L9 24h17z" fill={role('accent')} />
        </svg>
        <div style={{ fontFamily: 'Outfit', fontSize: 46 }}>{t('brand.name')}</div>
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flexGrow: 1,
          justifyContent: 'center',
          padding: '0 64px',
        }}
      >
        {event ? (
          // Not a fragment: next/og lays one out as a row.
          <div style={COLUMN}>
            <div style={{ fontSize: 38, fontWeight: 700, color: role('signal') }}>
              {eventDay(event.startsAtLocal, event.timezone)}
            </div>
            <div
              style={{
                display: 'block',
                fontSize: event.title.length > 45 ? 60 : 80,
                fontWeight: 700,
                lineHeight: 1.1,
                letterSpacing: '-0.015em',
                lineClamp: 3,
              }}
            >
              {event.title}
            </div>
            <div style={{ fontSize: 34, color: role('text-muted') }}>
              {t('planCard.timeNear', {
                time: eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone),
                place: event.placeName ?? event.cityName,
              })}
            </div>
            {price && (
              <div style={{ display: 'flex' }}>
                <div
                  style={{
                    padding: '10px 26px',
                    borderRadius: 999,
                    fontSize: 32,
                    fontWeight: 700,
                    background: role('accent-surface'),
                    color: role('accent-pressed'),
                  }}
                >
                  {price}
                </div>
              </div>
            )}
          </div>
        ) : (
          // Not a fragment: next/og lays one out as a row.
          <div style={COLUMN}>
            <div style={{ fontSize: 80, fontWeight: 700, lineHeight: 1.1 }}>
              {t('welcome.title')}
            </div>
            <div style={{ fontSize: 36, color: role('text-muted') }}>{t('brand.tagline')}</div>
          </div>
        )}
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: 'Atkinson', data: regular, weight: 400 },
        { name: 'Atkinson', data: bold, weight: 700 },
        { name: 'Outfit', data: wordmark, weight: 600 },
      ],
      // next/og's default is a year, for anyone. A host can move an event or hide its place.
      headers: { 'cache-control': 'public, max-age=300' },
    },
  );
}
