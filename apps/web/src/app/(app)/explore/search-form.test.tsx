import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SearchForm } from './search-form';

it('sends the filters that are on with the search, and leaves out the ones that are off', () => {
  const html = renderToStaticMarkup(
    <SearchForm
      id="q"
      q="skates"
      keep={{ tag: 'outdoors', when: undefined, view: 'map' }}
      label="Search events"
      placeholder=""
    />,
  );
  const sent = [...html.matchAll(/<input[^>]*>/g)].map(([input]) => [
    / name="([^"]*)"/.exec(input)?.[1],
    / value="([^"]*)"/.exec(input)?.[1],
  ]);
  expect(sent).toEqual([
    ['tag', 'outdoors'],
    ['view', 'map'],
    ['q', 'skates'],
  ]);
  expect(html).toContain('action="/explore"');
});
