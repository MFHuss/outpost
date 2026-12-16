import { ImageResponse } from 'next/og';
import { tokens } from '@outpost/design-tokens';
import { t } from '@outpost/i18n';
import { eventDay, eventTimes } from '@/lib/format';
import { getEvent } from './data';

export const alt = 'Event details on Outpost';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const role = (name: string) => (tokens.role as Record<string, string>)[name]!;

/**
 * The link card WhatsApp and iMessage show (screen 4.11). Crawlers have no
 * session and no invite token, so private events get the plain brand card and
 * never leak their details.
 */
export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // A failed read gets the plain brand card, as a private event does: never a broken image.
  const event = await getEvent(slug).catch(() => null);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        // A paper note pinned to cork, like the cards in the app (ADR 0028).
        background: role('surface'),
        border: `24px solid ${role('canvas')}`,
        padding: 56,
        color: role('text'),
        fontFamily: 'sans-serif',
      }}
    >
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 40, fontWeight: 700 }}
      >
        <div style={{ width: 28, height: 28, background: role('pin'), borderRadius: 999 }} />
        {t('brand.name')}
      </div>
      {event ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 36, color: role('accent-pressed'), fontWeight: 700 }}>
            {eventDay(event.startsAtLocal, event.timezone)}
          </div>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.05 }}>{event.title}</div>
          <div style={{ fontSize: 34, color: role('text-muted') }}>
            {`${eventTimes(event.startsAtLocal, event.endsAtLocal, event.timezone)} · ${event.placeName ?? event.cityName}`}
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 72, fontWeight: 800 }}>{t('welcome.title')}</div>
      )}
      <div style={{ fontSize: 30, color: role('text-muted') }}>{t('brand.tagline')}</div>
    </div>,
    size,
  );
}
