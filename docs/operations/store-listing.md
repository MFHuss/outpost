# Store listing: privacy answers

*As of 2026-12-22, read from the code. The answers to copy into App Store Connect ("App Privacy") and Play Console ("Data safety"). The owner gives the final answer in both. Check this page again when the app starts sending something new, and keep it in step with `COLLECTED_DATA` in `apps/mobile/app.config.ts`, which writes the same list into the iOS privacy manifest.*

**For both stores:** nothing is used for tracking or advertising, and there is no analytics or crash-reporting service in the app. Everything below is linked to the account and used only to make the app work ("App functionality").

| Apple's type | What it is in Outpost | Play's type |
|---|---|---|
| Name | Display name, and the full name if given | Personal info: Name |
| Email address | Sign-in and email notices | Personal info: Email address |
| User ID | Username and account ID | Personal info: User IDs |
| Device ID | The push token, when notifications are on | Device or other IDs |
| Contacts | Friends, crews and blocks made in the app. The phone's address book is never read | Personal info: Other info |
| Photos or videos | Profile, event and recap photos the person picks | Photos and videos: Photos |
| Other user content | Events, bio, communities, announcements, reports | App activity: Other user-generated content |
| Purchase history | Paid spots and refunds | Financial info: Purchase history |
| Other data types | Date of birth (age check), pronouns, neighbourhood | Personal info: Other info |
| Payment info | Card details go from the app straight to Stripe; Outpost never has them. Stripe's own manifest declares this type, so the app's does not repeat it | Financial info: User payment info |

**Not collected:**

- **Location.** "Near me" rounds the position to two decimals (about a kilometre) on the phone, sends it with that search and does not store it. Request logs leave out the query string ([logging-events.md](../compliance/logging-events.md)). Apple counts data as collected when it is kept longer than the request needs. If the owner would rather declare it, it is *coarse location*, not linked. Play asks about data that leaves the phone, and has its own exception for data only processed in memory for the request.
- **Searches**, for the same reason.

Definitions, UNVERIFIED against the two forms themselves until the accounts exist: [Apple, app privacy details](https://developer.apple.com/app-store/app-privacy-details/) and [Google, Data safety](https://support.google.com/googleplay/android-developer/answer/10787469).

**Export compliance.** The app answers "no non-exempt encryption" (`ITSAppUsesNonExemptEncryption` is false), so App Store Connect does not ask at each upload. It uses HTTPS, the system keychain and Stripe's card encryption, and has no encryption of its own. Apple treats the operating system's encryption as [typically exempt](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations) and says a yearly self-classification report to the U.S. government may still be needed. Whether it is needed here is the owner's to check.

## Account deletion (Play Console, "Data deletion")

*Checked against [Google's requirements](https://support.google.com/googleplay/android-developer/answer/13327111) on 2026-12-23.* An app that lets people make an account needs a way to delete it in the app **and** a web address where they can ask for the same without installing the app again. The page has to load, name the app or developer as the store listing does, make the way to delete easy to find, and say what is kept and for how long.

- **Web address to enter:** `<APP_URL>/help/delete-account` for production (the web app's public origin, once there is a domain). It works signed out and without JavaScript, and its button leads through sign-in to Delete account in Settings, which does need JavaScript.
- **"Do you let users delete some data without deleting the account?"** Yes: photos, private interests and the profile's own fields can be removed in the app and on the web. The question's exact wording is UNVERIFIED until the form can be opened.
- **Before submitting:** set `SUPPORT_EMAIL` (the page then says where to write when someone can't sign in or is suspended), and decide the retention periods in OQ-5. Until then the page says that payment, report and security records have no end date yet.
- When what deletion does changes (`ACCOUNT_DELETION_COVERAGE` in `apps/api/src/identity/account.ts`) or a retention period is set, change the page's text in `en.json` (`deletePage` and `account`) in the same pull request.
