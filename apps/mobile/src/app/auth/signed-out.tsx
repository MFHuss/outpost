import { Redirect } from 'expo-router';

/** Where Cognito's logout page sends people back to (outpost://auth/signed-out). */
export default function SignedOut() {
  return <Redirect href="/" />;
}
