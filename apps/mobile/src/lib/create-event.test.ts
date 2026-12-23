import { describe, expect, it, vi } from 'vitest';
import {
  changed,
  dateForPicker,
  dateFromPicker,
  emptyDraft,
  feeCents,
  foldsWith,
  hostsNoMore,
  inWords,
  foldValues,
  goNoGoHours,
  paymentsKnown,
  paymentsSetupFrom,
  payoutsUrl,
  pricePreview,
  refusedField,
  savePlan,
  timeForPicker,
  timeFromPicker,
  toEventInput,
  withChange,
  type CreateDraft,
  type SaveCalls,
} from './create-event';

const VENUE = {
  id: '3f1c2b9e-8d4a-4c6b-9e2f-1a2b3c4d5e6f',
  name: 'Riley Park',
  address: '800 12 St NW, Calgary',
  lat: 51.06,
  lng: -114.09,
};
/** What a host gives in the three fields that are never folded away. */
const three: CreateDraft = {
  ...emptyDraft(),
  title: 'Thursday pickup soccer',
  venue: VENUE,
  date: '2026-10-08',
};

describe('create event', () => {
  it('makes a whole free event out of three fields', () => {
    const result = toEventInput(three);
    expect(result.ok && result.value).toMatchObject({
      title: 'Thursday pickup soccer',
      venueId: VENUE.id,
      // 6:30 p.m. in Calgary, whatever zone the phone is in.
      startsAt: '2026-10-09T00:30:00.000Z',
      durationMinutes: 120,
      repeat: 'none',
      minSpots: 4,
      maxSpots: 12,
      visibility: 'open',
      locationReveal: 'public',
      guestsCanInvite: true,
      hostNote: null,
      communityId: null,
    });
  });

  it('sends the address and the area of a private place, never a venue picked before', () => {
    const home = { ...three, privateMode: true, privateAddress: '12 Example Lane NE' };
    const sent = toEventInput({ ...home, area: { ...VENUE, name: 'Bridgeland' } });
    expect(sent.ok && sent.value.privatePlace).toEqual({
      address: '12 Example Lane NE',
      areaName: 'Bridgeland',
      lat: 51.06,
      lng: -114.09,
    });
    expect(sent.ok && sent.value.venueId).toBeUndefined();
    const missing = toEventInput({ ...home, privateAddress: '' });
    expect(!missing.ok && missing.errors).toEqual({
      privateAddress: 'errors.event.privateAddress',
      privateArea: 'errors.event.privateArea',
    });
  });

  it('shows the errors of the three texts and never the validator’s own words', () => {
    const result = toEventInput({
      ...three,
      hostNote: 'See https://example.com',
      dayPlan: 'a'.repeat(61),
      minSpots: '900',
      maxSpots: '950',
    });
    expect(!result.ok && result.errors).toEqual({
      hostNote: 'errors.event.noLinks',
      dayPlan: 'errors.event.dayPlanLong',
      minSpots: 'errors.event.spotsMax',
      maxSpots: 'errors.event.spotsMax',
    });
  });

  it('returns i18n keys for what is missing', () => {
    const result = toEventInput({ ...emptyDraft(), minSpots: '12', maxSpots: '4' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.title).toBe('errors.event.titleShort');
      expect(result.errors.venueId).toBe('errors.event.venueRequired');
      expect(result.errors.startsAt).toBeDefined();
    }
  });
});

describe('paid create', () => {
  const ready = { ...three, title: 'Thursday pottery night' };
  const on = { serviceFeeBps: 500, payoutsReady: true };

  it('lets a free event go out when the payments config read fails, with no payment fields', () => {
    const base = { configPending: false, configError: true, enabled: false, accountPending: false };
    expect(paymentsKnown(base)).toBe(true);
    expect(paymentsKnown({ ...base, configPending: true, configError: false })).toBe(false);
    expect(
      paymentsKnown({ ...base, configError: false, enabled: true, accountPending: true }),
    ).toBe(false);
    const free = { ...ready, price: '' };
    const out = toEventInput(free, undefined);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.value).not.toHaveProperty('priceCents');
      expect(out.value).not.toHaveProperty('refundPolicy');
      expect(out.value).not.toHaveProperty('goNoGoHoursBefore');
    }
  });

  it('opens the payouts page only over https', () => {
    expect(payoutsUrl('https://outpost.example/')).toBe(
      'https://outpost.example/you/settings/payouts',
    );
    expect(payoutsUrl('http://outpost.example')).toBeNull();
    expect(payoutsUrl('javascript:alert(1)')).toBeNull();
  });

  it('rounds the fee the way the web preview does', () => {
    // 5% of $12.50 is 62.5 cents: Math.round goes up.
    expect(feeCents(1250, 500)).toBe(63);
    expect(pricePreview('12.50', 500)).toEqual({ paid: true, priceCents: 1250, allInCents: 1313 });
    expect(pricePreview('', 500).paid).toBe(false);
    expect(pricePreview('nope', 500)).toEqual({ paid: false, priceCents: 0, allInCents: 0 });
  });

  it('never turns a typed price into a free event when payments could not be read', () => {
    const r = toEventInput({ ...ready, price: '20' });
    expect(!r.ok && r.errors).toEqual({ priceCents: 'createPlan.priceHeld' });
  });

  it('sends a price of 0 and the defaults for a free event when payments are on', () => {
    const r = toEventInput(ready, on);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        priceCents: 0,
        refundPolicy: 'full_until_48h',
        goNoGoHoursBefore: 48,
      });
    }
  });

  it('sends the host price, policy and decision time for a paid event', () => {
    const r = toEventInput(
      { ...ready, price: '$15.50', refundPolicy: 'half', goNoGoHoursBefore: '72' },
      on,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        priceCents: 1550,
        refundPolicy: 'half',
        goNoGoHoursBefore: 72,
        repeat: 'none',
      });
    }
  });

  it('falls back to 48 hours for an empty or unreadable decision time', () => {
    expect(goNoGoHours('')).toBe(48);
    expect(goNoGoHours('abc')).toBe(48);
    expect(goNoGoHours(' 24 ')).toBe(24);
  });

  it('returns i18n keys for price and decision time problems', () => {
    const cheap = toEventInput({ ...ready, price: '0.50' }, on);
    expect(cheap.ok).toBe(false);
    if (!cheap.ok) expect(cheap.errors.priceCents).toBe('errors.event.priceMin');
    const rich = toEventInput({ ...ready, price: '1000.01' }, on);
    expect(rich.ok).toBe(false);
    if (!rich.ok) expect(rich.errors.priceCents).toBe('errors.event.priceMax');
    const garbled = toEventInput({ ...ready, price: 'ten' }, on);
    expect(garbled.ok).toBe(false);
    if (!garbled.ok) expect(garbled.errors.priceCents).toBe('errors.event.priceUnreadable');
    const trailingDot = toEventInput({ ...ready, price: '15.' }, on);
    expect(trailingDot.ok).toBe(false);
    if (!trailingDot.ok) expect(trailingDot.errors.priceCents).toBe('errors.event.priceUnreadable');
  });

  it('holds the decision time to 2..336 hours like the web number field, even when hidden', () => {
    expect(goNoGoHours('1')).toBe(2);
    expect(goNoGoHours('0')).toBe(2);
    expect(goNoGoHours('999')).toBe(336);
    for (const hours of ['1', '999']) {
      // A price typed and then cleared leaves the field hidden: it must not block saving.
      expect(toEventInput({ ...ready, price: '', goNoGoHoursBefore: hours }, on).ok).toBe(true);
    }
    const r = toEventInput({ ...ready, price: '20', goNoGoHoursBefore: '1' }, on);
    expect(r.ok && r.value.goNoGoHoursBefore).toBe(2);
  });

  it('refuses approval for a paid event, and a typed price switches it to open', () => {
    const r = toEventInput({ ...ready, price: '20', visibility: 'approval' }, on);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.visibility).toBe('errors.event.paidNoApproval');
    const asked: CreateDraft = { ...ready, visibility: 'approval' };
    expect(withChange(asked, { price: '20' }).visibility).toBe('open');
    expect(withChange(asked, { price: '' }).visibility).toBe('approval');
  });

  it('gates on the API: off, ready, and not ready', () => {
    const cfg = { enabled: true, serviceFeeBps: 500 };
    expect(paymentsSetupFrom({ ...cfg, enabled: false }, { status: 'active' })).toBeUndefined();
    expect(paymentsSetupFrom(undefined, undefined)).toBeUndefined();
    expect(paymentsSetupFrom(cfg, { status: 'active' })).toEqual(on);
    for (const account of [{ status: 'onboarding' }, { status: 'none' }, undefined]) {
      expect(paymentsSetupFrom(cfg, account)?.payoutsReady).toBe(false);
    }
  });
});

describe('what follows from a change', () => {
  it('drops the repeat for a price or a private address, but not on a draft the API holds', () => {
    const weekly: CreateDraft = { ...three, repeat: 'weekly' };
    expect(withChange(weekly, { price: '15' }).repeat).toBe('none');
    expect(withChange(weekly, { privateMode: true }).repeat).toBe('none');
    const saved = { ...weekly, saved: { id: '1', slug: 'soccer' } };
    expect(withChange(saved, { price: '15' }).repeat).toBe('weekly');
  });

  it('lets guests invite only for open events, until the host chooses', () => {
    const asked = withChange(three, { visibility: 'approval' });
    expect(asked.guestsCanInvite).toBe(false);
    expect(withChange(asked, { visibility: 'open' }).guestsCanInvite).toBe(true);
    const chosen = withChange(three, { guestsCanInvite: true });
    expect(withChange(chosen, { visibility: 'invite_link' }).guestsCanInvite).toBe(true);
  });
});

describe('the pickers', () => {
  it('carry a Calgary day and time through the phone’s zone unchanged', () => {
    for (const date of ['2026-12-24', '2027-03-14', '2027-11-07']) {
      expect(dateFromPicker(dateForPicker(date))).toBe(date);
    }
    // 2:30 a.m. doesn't exist on the night the clocks change in most zones.
    for (const time of ['00:00', '02:30', '18:30']) {
      expect(timeFromPicker(timeForPicker(time))).toBe(time);
    }
  });
});

describe('the folded parts', () => {
  const nothing = { tags: [], community: null, payments: undefined };

  it('say what a plan of three fields will be', () => {
    expect(foldValues(three, nothing)).toEqual({
      time: ['6:30 p.m., 2 hours'],
      more: ['Nothing added yet'],
      how: ['Nothing added yet'],
      spots: ['At least 4, room for 12', 'Free'],
      who: ['Anyone', 'Everyone sees the exact place', 'Guests can invite friends'],
    });
  });

  it('say everything a paid plan is sent with, the hours as they are sent', () => {
    const paid = { ...three, price: '10', refundPolicy: 'none' as const, goNoGoHoursBefore: '1' };
    const values = foldValues(paid, {
      ...nothing,
      payments: { serviceFeeBps: 1000, payoutsReady: true },
    });
    expect(values.spots.slice(2)).toEqual([
      "No refunds once it's confirmed",
      'Go or no-go 2 hours before the start',
    ]);
  });

  it('say that guests can’t invite, and that a community is set before its name is known', () => {
    const values = foldValues({ ...three, guestsCanInvite: false, communityId: 'c1' }, nothing);
    expect(values.who.slice(2)).toEqual([
      "Guests can't invite friends",
      "One of your communities. We couldn't load its name yet.",
    ]);
  });

  it('say what was chosen, and that a private address is for the people who are in', () => {
    const values = foldValues(
      {
        ...three,
        privateMode: true,
        repeat: 'weekly',
        hostNote: 'Bring a mug.',
        tagIds: ['b'],
        price: '10',
        communityId: 'c1',
      },
      {
        tags: [
          { id: 'a', label: 'Hiking' },
          { id: 'b', label: 'Come solo' },
        ],
        community: 'Bow River Run Club',
        payments: { serviceFeeBps: 1000, payoutsReady: true },
      },
    );
    expect(values.time).toEqual(['6:30 p.m., 2 hours. Every week.']);
    expect(values.more).toEqual(['Bring a mug.', 'Come solo']);
    expect(values.spots[1]).toBe('People pay $11.00. You receive $10.00 each.');
    expect(values.who.slice(1)).toEqual([
      "People see the exact place once they're in",
      'Guests can invite friends',
      'Bow River Run Club',
    ]);
  });

  it('open for the errors in them, and the time for a start that is refused', () => {
    expect(foldsWith({ title: 'x', dayPlan: 'x', minSpots: 'x', maxSpots: 'x' }, three)).toEqual([
      'how',
      'spots',
    ]);
    expect(foldsWith({ startsAt: 'x' }, three)).toEqual(['time']);
    expect(foldsWith({ startsAt: 'x' }, emptyDraft())).toEqual([]);
  });
});

describe('a change to the form', () => {
  const form = { draft: three, errors: {}, saving: null };

  it('waits while a save is on its way, so nothing typed is lost with the finished form', () => {
    const saving = { ...form, saving: 'publish' as const };
    expect(changed(saving, { title: 'Typed too late' })).toBe(saving);
    expect(changed(form, { title: 'In time' }).draft.title).toBe('In time');
  });

  it('takes away the errors it answers: a later start answers a decision time that has passed', () => {
    const errors = { goNoGoHoursBefore: 'x', title: 'x' };
    expect(changed({ ...form, errors }, { date: '2027-06-01' }).errors).toEqual({ title: 'x' });
    expect(changed({ ...form, errors }, { goNoGoHoursBefore: '3' }).errors).toEqual({ title: 'x' });
  });
});

describe('a community the person no longer hosts', () => {
  const kept = { ...three, communityId: 'c1' };

  it('is known only from a list that has loaded without it', () => {
    expect(hostsNoMore(kept, undefined)).toBe(false);
    expect(hostsNoMore(kept, [{ id: 'c1' }])).toBe(false);
    expect(hostsNoMore(kept, [{ id: 'c2' }])).toBe(true);
    expect(hostsNoMore(kept, [])).toBe(true);
    expect(hostsNoMore(three, [])).toBe(false);
  });
});

describe('saving', () => {
  const input = (() => {
    const r = toEventInput(three);
    if (!r.ok) throw new Error('not valid');
    return r.value;
  })();
  const HELD = { id: 'e1', slug: 'soccer' };
  const refusal = (code: string) => Object.assign(new Error(code), { code });
  const calls = (over: Partial<SaveCalls> = {}) => ({
    create: vi.fn(async () => HELD),
    update: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
    held: vi.fn(async () => {}),
    codeOf: (e: unknown) => (e as { code?: string }).code,
    unanswered: (e: unknown) => (e as Error).message === 'timeout',
    ...over,
  });

  it('creates and publishes, or only saves', async () => {
    const c = calls();
    expect(await savePlan('publish', input, null, c)).toEqual({
      done: true,
      slug: 'soccer',
      outcome: { published: '1' },
    });
    expect(await savePlan('draft', input, null, c)).toMatchObject({ outcome: { saved: 'draft' } });
    expect(c.publish).toHaveBeenCalledTimes(1);
  });

  it('keeps the form for a refusal a field can answer, and changes that draft the next time', async () => {
    const refused = calls({
      publish: vi.fn().mockRejectedValue(refusal('payout_account_required')),
    });
    const first = await savePlan('publish', input, null, refused);
    expect(first).toMatchObject({ done: false, saved: HELD });
    expect(refusedField('payout_account_required')?.field).toBe('priceCents');
    const again = calls();
    expect(await savePlan('publish', input, HELD, again)).toMatchObject({ done: true });
    expect(again.create).not.toHaveBeenCalled();
    expect(again.update).toHaveBeenCalledWith('e1', input);
  });

  it('keeps the form for a decision time that has passed, at the hours', async () => {
    const refused = calls({ publish: vi.fn().mockRejectedValue(refusal('go_no_go_passed')) });
    expect(await savePlan('publish', input, null, refused)).toMatchObject({
      done: false,
      saved: HELD,
    });
    const { field, message } = refusedField('go_no_go_passed')!;
    expect(foldsWith({ [field]: message }, three)).toEqual(['spots']);
    expect(inWords({ [field]: message })).toEqual({
      goNoGoHoursBefore:
        'The time to decide has already passed. Pick fewer hours before the start, or a later start.',
    });
  });

  it('hands over the id of a new draft before publishing, whatever comes of that', async () => {
    const c = calls({ publish: vi.fn().mockRejectedValue(refusal('unauthorized')) });
    await savePlan('publish', input, null, c);
    expect(c.held).toHaveBeenCalledWith(HELD);
    expect(vi.mocked(c.held).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(c.publish).mock.invocationCallOrder[0]!,
    );
    const again = calls();
    await savePlan('publish', input, HELD, again);
    expect(again.held).not.toHaveBeenCalled();
  });

  it('starts over when the draft was deleted meanwhile, and only then', async () => {
    const gone = calls({ update: vi.fn().mockRejectedValue(refusal('event_not_found')) });
    expect(await savePlan('draft', input, HELD, gone)).toMatchObject({ done: true });
    expect(gone.create).toHaveBeenCalledTimes(1);
    const offline = calls({ update: vi.fn().mockRejectedValue(new Error('offline')) });
    expect(await savePlan('draft', input, HELD, offline)).toMatchObject({
      done: false,
      saved: HELD,
    });
    expect(offline.create).not.toHaveBeenCalled();
  });

  it('stays when nothing was saved, and claims nothing when publishing got no answer', async () => {
    const offline = calls({ create: vi.fn().mockRejectedValue(new Error('offline')) });
    expect(await savePlan('publish', input, null, offline)).toMatchObject({
      done: false,
      saved: null,
    });
    const silent = calls({ publish: vi.fn().mockRejectedValue(new Error('timeout')) });
    expect(await savePlan('publish', input, null, silent)).toEqual({
      done: true,
      slug: 'soccer',
      outcome: {},
    });
    const other = calls({ publish: vi.fn().mockRejectedValue(refusal('already_published')) });
    expect(await savePlan('publish', input, null, other)).toMatchObject({
      outcome: { error: 'already_published' },
    });
  });
});
