import Link from 'next/link';
import { t } from '@outpost/i18n';
import { chipStyles } from '@/components/chip-styles';

const PLACES = [
  { key: 'friends', href: '/you/people' },
  { key: 'crews', href: '/you/crews' },
  { key: 'communities', href: '/c' },
] as const;

/** The three places the People tab stands for. For members: two of the three need an account. */
export function PeopleHub({ current }: { current: (typeof PLACES)[number]['key'] }) {
  return (
    <nav aria-label={t('shell.people')} className="flex flex-wrap gap-2">
      {PLACES.map(({ key, href }) => (
        <Link
          key={key}
          href={href}
          className={chipStyles(key === current)}
          aria-current={key === current ? 'page' : undefined}
        >
          {t(`peopleHub.${key}`)}
        </Link>
      ))}
    </nav>
  );
}
