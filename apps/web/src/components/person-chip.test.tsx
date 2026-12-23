import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProfileLink } from './person-chip';

describe('ProfileLink', () => {
  it('links to the profile', () => {
    expect(renderToStaticMarkup(<ProfileLink username="sam">Sam</ProfileLink>)).toContain(
      'href="/u/sam"',
    );
  });

  it('is plain text for someone who deleted their account: they have no page', () => {
    const html = renderToStaticMarkup(<ProfileLink username="">Former member</ProfileLink>);
    expect(html).toContain('Former member');
    expect(html).not.toContain('<a');
  });
});
