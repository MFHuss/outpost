import { NotFoundMessage } from '@/components/not-found-message';

/** A page under the header that isn't there, or isn't for this person (the staff console). */
export default function AppNotFound() {
  return (
    <div className="py-12">
      <NotFoundMessage />
    </div>
  );
}
