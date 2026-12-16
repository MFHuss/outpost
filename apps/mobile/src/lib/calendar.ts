// "Add to calendar" (screen 4.5). Opens the phone's own new-event form,
// pre-filled, so the person sees and saves it themselves. If that isn't
// available, falls back to the event's .ics file from the API.
import * as Calendar from 'expo-calendar/legacy';
import * as Linking from 'expo-linking';
import type { Schemas } from '@outpost/api-client';
import { config } from './config';
import { logWarning } from './log';

type Detail = Schemas['EventDetailDto'];

export async function addToCalendar(
  event: Detail,
  shareUrl: string,
): Promise<'saved' | 'dismissed' | 'opened-file'> {
  const location = event.place ? `${event.place.name}, ${event.place.address}` : event.cityName;
  try {
    const result = await Calendar.createEventInCalendarAsync({
      title: event.title,
      startDate: new Date(event.startsAt),
      endDate: new Date(event.endsAt),
      timeZone: event.timezone,
      location,
      url: shareUrl,
      notes: shareUrl,
    });
    return result.action === 'saved' ? 'saved' : 'dismissed';
  } catch (e) {
    logWarning('System calendar form unavailable, opening the .ics file', e);
    await Linking.openURL(
      `${config.apiUrl}/v1/events/by-slug/${encodeURIComponent(event.slug)}/calendar.ics`,
    );
    return 'opened-file';
  }
}
