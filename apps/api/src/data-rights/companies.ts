import { t } from '@outpost/i18n';
import type { Env } from '../config/env.js';

/**
 * Companies that hold some of a person's data, as the copy of their data lists them
 * (spec 2.7). Each name must appear in docs/compliance/vendor-register.md (a unit
 * test checks). Listed only where this environment really uses them: never a state
 * that isn't real.
 */
export interface Company {
  name: string;
  holds: (env: Env) => string;
  applies: (env: Env) => boolean;
}

const deployed = (env: Env) => env.APP_ENV !== 'local';

export const COMPANIES: Company[] = [
  {
    name: 'Amazon Web Services',
    applies: deployed,
    holds: (env) =>
      t(env.EMAIL_FROM ? 'dataExport.companies.awsEmail' : 'dataExport.companies.aws'),
  },
  { name: 'Vercel', applies: deployed, holds: () => t('dataExport.companies.vercel') },
  {
    name: 'Stripe',
    applies: (env) => env.PAYMENTS_PROVIDER === 'stripe',
    holds: () => t('dataExport.companies.stripe'),
  },
  {
    // Listed for the web's reports too, which bring a browser's address with them: set the web's
    // DSN and this one together (ADR 0064).
    name: 'Sentry',
    applies: (env) => deployed(env) && !!env.SENTRY_DSN,
    holds: () => t('dataExport.companies.sentry'),
  },
  { name: 'Expo (EAS)', applies: deployed, holds: () => t('dataExport.companies.phone') },
  { name: 'Google', applies: deployed, holds: () => t('dataExport.companies.phone') },
  { name: 'Apple', applies: deployed, holds: () => t('dataExport.companies.phone') },
];

/** The list for this environment, or the test-system sentence when none apply. */
export function companiesFor(env: Env): { name: string; holds: string }[] | string {
  const list = COMPANIES.filter((c) => c.applies(env)).map((c) => ({
    name: c.name,
    holds: c.holds(env),
  }));
  return list.length ? list : t('dataExport.companies.none');
}
