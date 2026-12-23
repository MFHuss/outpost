// The rules for what this page says are in @outpost/validation (event-page.ts), shared with the
// Expo app. These are the API's own shapes, which the page also reads.
import type { Schemas } from '@outpost/api-client';

export type EventDetail = Schemas['EventDetailDto'];
export type MyPayment = Schemas['MyPaymentDto'];
