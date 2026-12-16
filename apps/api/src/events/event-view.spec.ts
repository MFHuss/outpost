import { stricterVisibility } from './event-view.js';

describe('stricterVisibility', () => {
  it('takes the new value for a first join', () => {
    expect(stricterVisibility(undefined, 'friends')).toBe('friends');
    expect(stricterVisibility(null, 'quiet')).toBe('quiet');
  });

  it('applies a new quiet rule to someone coming back', () => {
    expect(stricterVisibility('friends', 'quiet')).toBe('quiet');
    expect(stricterVisibility('public', 'quiet')).toBe('quiet');
  });

  it('keeps a quiet choice made for this event', () => {
    expect(stricterVisibility('quiet', 'friends')).toBe('quiet');
    expect(stricterVisibility('quiet', 'public')).toBe('quiet');
  });

  it('never makes anyone more visible than either value', () => {
    expect(stricterVisibility('friends', 'public')).toBe('friends');
    expect(stricterVisibility('public', 'friends')).toBe('friends');
    expect(stricterVisibility('public', 'public')).toBe('public');
  });
});
