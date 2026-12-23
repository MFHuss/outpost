import { router } from 'expo-router';

/**
 * Back to the Home that is already there, closing what is open on top of it. `navigate('/')` puts
 * a second set of tabs on the stack, with the closed screens a Back away.
 */
export const goHome = () => router.dismissTo('/');
