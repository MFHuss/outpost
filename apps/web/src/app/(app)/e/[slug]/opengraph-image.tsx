import { ImageResponse } from 'next/og';
import { t } from '@outpost/i18n';
import { eventDay, eventTimes } from '@/lib/format';
import { getEvent } from './data';

export const alt = 'Event details on Outpost';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/**
 * The link card WhatsApp and iMessage show (screen 4.11). Crawlers have no
 * session and no invite token, so private events get the plain brand card and
 * never leak their details.
 */
export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const event = await getEvent(slug);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: '#FFF8F4',
        padding: 72,
        color: '#2D1608',
        fontFamily: 'sans-serif',
      }}
    >
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 40, fontWeight: 700 }}
      >
        <div style={{ width: 20, height: 56, background: '#FF8050', borderRadius: 6 }} />
        {t('brand.name')}
      </div>
      {event ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 36, color: '#A63A1B', fontWeight: 700 }}>
            {eventDay(event.startsAt, event.timezone)}
          </div>
          <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 1.05 }}>{event.title}</div>
          <div style={{ fontSize: 34, color: '#7A4030' }}>
            {`${eventTimes(event.startsAt, event.endsAt, event.timezone)} · ${event.placeName ?? event.cityName}`}
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 72, fontWeight: 800 }}>{t('welcome.title')}</div>
      )}
      <div style={{ fontSize: 30, color: '#7A4030' }}>{t('brand.tagline')}</div>
    </div>,
    size,
  );
}
