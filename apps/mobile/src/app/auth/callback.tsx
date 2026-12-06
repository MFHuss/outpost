import { Redirect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

// The Cognito redirect (outpost://auth/callback). The auth session normally
// catches it first; if the system opens the app with it instead, finish the
// session and move on. The root layout's guards pick the right screen.
WebBrowser.maybeCompleteAuthSession();

export default function AuthCallback() {
  return <Redirect href="/" />;
}
