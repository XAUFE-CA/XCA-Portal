---
document: privacy
locale: en
title: Privacy Policy
description: How XCA Portal processes personal information in public browsing, accounts and authentication, the account center, membership and permissions, activity registration and check-in, Showcase submissions, unified identity authorization, and external resource requests.
updated: "2026-12-28"
status: effective
---

::ui-card{as="section" surface="auto" data-testid="legal-summary"}

## TL;DR · At a Glance

- **What we collect:** Public browsing generates necessary network and security logs; invited accounts also involve email addresses, profiles, authentication and membership records; joining activities or submitting to the Showcase adds registration, check-in, submission and review records.
- **Activities and submissions:** Registration is by invitation only. Only signed-in active XCA members see speakers' full names. Others see surnames only. Author handles become public on approval. QR codes are read locally without uploading images or collecting location, facial data, or device fingerprints. Staff-assisted records differ from unauthorized proxy check-in. Cover uploads are off by default and run only on submission. Project covers go public after approval; activity covers follow visibility. Content administrators can view review and action records.
- **How we use it:** For running the Portal, authentication, managing the organization, running activities and security audits. We do not use it for advertising, profiling or personalized recommendations, or sell personal information.
- **Authentication security:** The Portal does not process account passwords. Where Passkey is enabled, the Portal does not receive fingerprints, facial images or other biometric data.
- **Applications and third parties:** Where unified identity is enabled, registered apps receive only the information you allow; approved first-party apps (without email access) complete your first sign-in without a confirmation screen. Mail, hosting and external links in activities and submissions may also involve personal information.
- **Retention and rights:** Retention varies by record. You can revoke application access and request access to, correction of or deletion of personal information by email.

This summary helps you understand the Policy. It does not replace the full text below or limit your rights under applicable law.
::

## 1. Scope and controller

### 1.1 Scope

This Policy applies to the public pages, browser terminal, activities (browsing, registration and waitlists, XCA Pulse check-in, live projection display, and personal activity records), the Showcase (submissions, review, and public display), account and authentication features, account center, membership and departments, administration workspace, unified identity (OIDC) authorization, and related operational functions of XCA Portal (the "Portal").

### 1.2 Controller

The Portal is operated by XCA (XAUFE Computer Association). XCA is the controller of personal information under this Policy.

### 1.3 External sites and applications

The Portal links to external sites such as GitHub and Neoverse-UI, and allows accounts to authorize registered applications that XCA has reviewed. Activity content and Showcase submissions may also contain external links. Those sites and applications process information under their own privacy policies, and this Policy does not apply to them.

### 1.4 Service boundaries

The Portal does not currently provide advertising, user profiling, personalized recommendations, public registration, or paid features. Activity content is published by activity administrators and displayed within its visibility settings. The Showcase accepts submissions only from active members, displays them publicly only after content administrator approval, and does not provide comments, direct messages, or general file uploads. As a unified identity provider, the Portal shares sign-in information with an app only after the account authorizes it; approved first-party apps follow the preauthorization rules in Section 2.9. Who can use an app, what it does, and how long it keeps data are decided by the app's operator. Accounts, membership, department affiliation, and system permissions are handled separately.

## 2. Information processed

### 2.1 Public browsing and security operations

Public pages do not require signing in. Public activity content and Showcase content do not require signing in; activities set to "Signed-in accounts" require signing in, and those set to "Active members only" require active membership. Hosting, proxy, and security operations process information required to serve each request, including IP address, request time, request path, HTTP status, and error category. Operational logs do not record request bodies, verification codes, invitation codes, check-in codes, session credentials, or email bodies.

To prevent abuse on sign-in and check-in requests, the server identifies the source IP address from the trusted proxy chain and stores only an HMAC digest generated with a separate key, the time window, and a count—never the raw IP address. Activity check-in also keeps short-lived counts in server memory, keyed by source IP address (the first 64 bits for IPv6) or account identifier; these counts are not saved to the database and are cleared after sitting idle.

Hosting and proxy services record access logs according to deployment configuration. XCA does not use access logs for advertising or user profiling.

### 2.2 Accounts, authentication, and profiles

Accounts are activated only through invitations. The Portal does not provide public registration, password sign-in, or password recovery. To keep accounts secure, the Portal does not collect, store, or process account passwords and uses passwordless authentication. Sign-in uses a one-time code sent to the bound email address. Where enabled, users can also enroll an authenticator app (TOTP) or a Passkey and use it to sign in. When changing the sign-in email, the Portal sends verification codes to both the current and new addresses and updates the bound email only after both verifications succeed. The Portal does not accept third-party OIDC account sign-in; it acts as a unified identity provider for registered applications.

Passkey verification is performed by the authenticator on the user's device. The Portal does not receive fingerprints, facial images, or other biometric data, and stores only the public-key credential, signature counter, and state required for verification.

| Data | Source | Purpose |
| --- | --- | --- |
| Email address | Invitation, sign-in, or sign-in email change request | Identify the account, deliver verification codes, and serve as the sign-in address |
| Username and invitation label | Both are optional on invitations. A missing username is randomly generated. The invitation label is for internal administration only. | The terminal, activity passes, and authorized apps identify the account by its current username. |
| Real name and academic details | New members complete their profile at first sign-in. Saving a profile requires college, major, entry year, and class. | Authorized staff can view real names in the directory, member details, role candidates, and speaker search. Section 2.4 covers activity lists. Activities exclude academic details. Neither field is used for terminal display or app authorization. |
| Bio and avatar | Users may write a bio and choose a preset avatar. | Display the profile in the account center |
| Account status and timestamps | Server records | Determine account availability, audit, and security |
| Invitation records | Administrator creates an invitation | Bind the target email and invitation preset, activate the account, revoke and expire the invitation, and associate the original role assignments used for approval; the database stores only the invitation token digest |
| Verification-code flow | Sign-in, activation, reauthentication, or sign-in email change request | Verify the email and limit resends and wrong attempts; verify the current and new email addresses separately when changing email; stores the HMAC digest of the code and the key version |
| Session records | Successful sign-in | Keep the user signed in and record the sign-in method and email verification time (for administrative actions that require reconfirmation); the database stores only a SHA-256 digest of the session credential, not the original |
| Step-up proof | Sensitive administrative operations or unified identity reauthentication | Records the account, session, purpose, target, verification method, and expiry for a one-time confirmation that the action is yours; invalid once used, expired, or after sign-out |
| Authentication operation records | Verification or sign-out request | Keeps a cancelled request from taking effect late; stores a random UUID, operation type, status, and timestamp |
| Passkey credentials | Registered by the user in account security | Store the public-key credential, signature counter, backup state, user-verification state, label, and registration, use, and revocation times for passwordless sign-in and management; private keys and biometric data remain on the user's device |
| TOTP credentials | Enrolled in account security | Store the encrypted shared secret, enrollment time, last accepted time step and recovery code digests for sign-in, step-up verification, replay prevention and removal. The browser creates the setup QR code locally. |

The Portal does not store plaintext verification codes, invitation credentials, or session credentials. Email addresses, invitation codes and verification codes entered through authentication flows do not enter terminal history, terminal output or Portal application logs; information entered manually in ordinary commands may enter history.

### 2.3 Membership, department, and permission records

Membership, department affiliation, and system permissions are maintained by XCA administrators in the administration workspace or controlled operational tools; accounts cannot apply for or change them. The Portal processes the following records:

- membership: membership status, join time, and status-change history;
- department affiliation: department, assignment time, and end time;
- role assignments: role, scope, grant and revocation operator, reason, and time;
- operation audit: target, before and after states, reason, operator, source, and time for membership, department, role, invitation, and account-disable operations.

Invitation and member lists show partially masked email addresses to administrators; the full email address is used only to match invitations and accounts. Operation audit records can only be added to; they cannot be edited or deleted through the Portal interface.

### 2.4 Activity registration, check-in, and personal activity records

The Activity Center offers browsing and registration by visibility (public, signed-in accounts, or active members) and eligibility (signed-in accounts or active members). Activity administrators and organizers can edit the title, summary, cover, categories, speakers, agenda, location, online link, resource links (up to 30 HTTPS links), and recap. Online links follow display rules; see Section 2.10 for covers.

Each activity may list up to 24 speakers with a name (1–80 characters), role or title (up to 100 characters), and bio (up to 300 characters). Editors must explain who will see the information and obtain the speaker's consent first. When an administrator with directory access selects an active member, the editor fills in their real name or, if absent, their username. It does not fill in the department, title, or bio. Saved speaker names are part of the activity and do not automatically change when a profile is edited.

Only signed-in active XCA members with access to an activity see speakers' full names. Guests and accounts without active membership see only surnames, with asterisks for the rest. If the surname cannot be determined, only asterisks appear. Accepting an invitation or registering for an activity does not by itself grant access to membership or attendance lists.

For external viewers, the Portal also masks exact matches of speaker names and names on member profiles in titles, descriptions, bios, agendas, and recaps. Images, spelling variants, and external materials still require manual review.

Eligible accounts may register or join the waitlist while registration is open. The Portal processes the following activity records:

| Data | Source | Purpose |
| --- | --- | --- |
| Registration and waitlist records | Account registration, cancellation, or administrator adjustment | Record the account, activity, registration status, waitlist order, registration, promotion and cancellation times, and the reason and operator for administrator adjustments |
| Activity organizer records | Activity administrator assignment or revocation | Identify accounts that may manage the activity and store the operator and time of assignments and revocations |
| Check-in sessions and verification records | Activity administrator opens check-in | Store check-in checkpoints, code rotation intervals, session state, random salt, dynamic QR token digests, and HMAC digests of manual codes (never plaintext) to verify check-in codes |
| Attendance records | Account QR scan, code entry, or administrator manual check-in | Record the account, activity, checkpoint, verification method, late flag, check-in time, recorder, and override or revocation reason and time; new entries can only be added, and revoking keeps the original record |
| Activity audit and export records | Activity management, registration adjustment, check-in control, manual check-in and revocation, and export | Store the operator, source, activity, target, before and after states, reason, and time, as well as the export type, row count, and time for security audit, statistics, and dispute handling |

- Check-in methods include dynamic QR codes, 6-character manual codes, and administrator manual check-in. When a dynamic QR code is opened, the check-in token in the URL fragment (after `#`) is immediately removed from the address bar; the server checks QR codes and manual codes under shared rate limits. Check-in does not collect GPS, location, facial data, or device fingerprints.
- Only when you open the camera or pick an image does the browser load the QR scanner and read the code locally on your device—camera frames and images are never uploaded. If the camera is unavailable, access is declined, or the code cannot be read, you can use a manual code where the organizer allows it. Browser settings control camera permission, and declining it does not affect other check-in methods.
- Activity administrators and organizers can view usernames and real names on organizer, registration, and attendance lists for activities they manage, without email or academic details. Reasons for registration adjustments and manual check-ins are for authorized administration and audit only, not returned in personal registration records. Exports contain usernames, participation data, and related notes. Matching names in titles and notes are masked. Exports exclude profile names, email addresses, and academic details. Each export is logged.
- The projection page shows only public activity details, the current rotating QR code and manual code, and aggregate counts—never participant names or individual check-in details. A projection link's token is shown only once when generated and stored as a digest; it lasts 8 hours by default and stops working if it expires, is replaced, the activity's visibility is narrowed, the activity ends, is cancelled, or is archived, or the admin who created it loses permission.
- An account can view its own Activity Pass and Activity Passport in the account center. If membership is suspended or ended, existing passes and past participation records are kept and are not deleted as a result.

### 2.5 Showcase submissions and review

You need an active account and active membership to submit to the Showcase. Once approved, the project and its author handle become public, but the reviewer does not. The handle defaults to your username. You can choose an alias instead. Credits outside the current format or matching a member name appear publicly as “XCA member”. The Portal masks matching names in public text and hides affected links without changing the original submission.

| Data | Source | Purpose |
| --- | --- | --- |
| Submission content | Entered by the user on the submission page | Store the project name, author signature (up to 40 characters), category, description, tags, preview source and link, source repository link, optional image identifier or site cover path, release date, version, device requirements, and changelog for review and public display |
| Submission records | Recorded by the server when a submission is sent | Associate the submitting account, a request ID that prevents duplicate submissions, submission time, status, and submission content to show your own submissions and support review |
| Review records | Content administrator approves, returns, or withdraws a project | Store the reviewer account, decision, reason, and time; returning and withdrawing require a reason that is shown to the submitter |
| Submitter actions | Submitter cancels a submission, withdraws a project, or deletes or restores a submission | Store the submitter account, action, submission ID and time; no reason is required |
| Permanent deletion by a content administrator | A content administrator confirms each withdrawn project and completes step-up verification | Store the administrator account, submission ID, reason for deletion and time for security audits and dispute resolution |

- To identify the correct project, content administrators can see the submission ID, project name, version, author display name and submission time of withdrawn projects eligible for permanent deletion.
- To verify actions and resolve disputes, content administrators can use Content audit to search records of reviews, author actions and cleanup. Records show the event ID, the IDs of the affected and original submissions, the actor's account ID, the action, reason and time. Automated cleanup has no actor. Content audit does not show project content or reasons flagged as containing sensitive information such as credentials or email addresses.
- Before you submit to the Showcase, the draft stays in page memory and is cleared when you sign out, switch accounts, or close the page. Submissions do not upload source files. A cover uploaded during submission is kept temporarily even if the submission fails to save (Sections 2.10 and 5.3). The reviewer is determined by the current session and cannot be chosen by the browser or submitter.
- When a published project is revised, the Portal links its submissions and retains submission and review records so the submitter can view past submissions and content administrators can compare versions during review. Unless withdrawn, the original remains public during review and if the revision is returned. Only an approved revision replaces it.
- When a submitter or content administrator withdraws a project, the Portal immediately ends public display, automatically returns any pending revision, and retains the records. If the submitter resubmits a project they withdrew, reviewers can compare the original content but cannot see the original cover. Section 5.3 governs retention of the original uploaded cover.
- Preview, repository, and other external links on public pages and submission lists take you to third-party sites that process network information under their own rules.

### 2.6 Browser storage

The Portal does not use third-party advertising or analytics cookies. The storage below supports page functions, authentication security, unified identity authorization, and notice display.

| Name | Type and lifetime | Purpose |
| --- | --- | --- |
| `__Host-xca_session` | Cookie, 24 hours by default | Maintain the sign-in session; production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain` |
| `__Host-xca_oidc` | Cookie, 5 minutes | Stores a temporary ID during application authorization or sign-out confirmation, invalid after confirmation; production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain` |
| `xca-theme` | Cookie, 1 year | Store the light, dark, or system theme choice |
| `xca-locale` | Cookie, 1 year | Store the interface language |
| `xca-intro-session` | Session storage, current tab | Record whether the full intro has been shown during this page load |
| `xca-preview-notice` | Local storage, retained until the notice text changes or site data is cleared | Remembers the checksum of the dismissed site preview notice so it does not reopen on every visit; computed from the notice text and contains no personal information |
| `xca-auth-operation-v1` | Local storage, deleted when the operation completes or is cancelled | Temporarily stores a random ID so a cancelled sign-in or verification request cannot take effect later |
| `xca-passkey-operation-v1` | Local storage, deleted when the operation completes or is cancelled | Temporarily stores a random ID used by Passkey management operations |
| `xca-auth-invalidate-v1` | Local storage, each notification overwrites the previous one | Notifies other tabs that sign-in state, profile, or permissions may have changed when direct same-origin tab messaging is unavailable; contains no credentials or profile data |
| `xca.terminal.session.v1` | Session storage, current tab | Store regular terminal output, command history, directory, and background, excluding identity lookup results. Deleted when the tab closes. |

A legacy `xca-theme` local storage record is migrated to a cookie on first access and then deleted.

### 2.7 Email delivery

Email OTPs are delivered by the configured SMTP mail provider. The provider receives the recipient email address, the verification email, and delivery metadata. Verification emails include both plain-text and HTML versions, with the verification code, expiry, and security tips, without referencing external images, fonts, or links. Email bodies do not enter the Portal's operational logs. When delivery fails, the Portal records the failure event without recording the verification code or email body.

### 2.8 Terminal, clipboard, and tabs

Terminal display records, command history, current directory, and background are stored in the current tab's session storage; they are restored after a refresh and deleted when the tab closes. Unsubmitted drafts and input remain in page memory. When you actively paste, the Portal reads clipboard content into terminal input and does not save it separately; whether that input is submitted or enters history depends on the command and input type. Same-origin tabs only broadcast notices that identity, profile, passkey inventory, or permissions may have changed; they do not transmit session credentials or profile content.

### 2.9 Unified identity and application authorization

Where unified identity is enabled for a deployment, the Portal acts as a unified identity provider (OIDC). Each registered app must be reviewed by XCA as a server-side (confidential) client, use the authorization code flow with PKCE S256, and exchange the authorization code on its own server. You see the app's name, description, current account, and requested scopes on the confirmation page before deciding.

Only first-party apps explicitly approved by XCA operations may be marked as preauthorized, and they cannot register the `email` scope. The first time an account signs in to such an app—with no prior authorization record (including any revoked record)—the Portal completes authorization directly without showing the confirmation page, sharing only the registered and requested `openid` and `profile` information (no email). If an existing grant already covers the requested scopes, the Portal reuses it. Confirmation is still required if the account previously revoked access, the app requests additional scopes, or the app is not preauthorized. An app cannot expand its own scopes or approve on your behalf. When an app asks you to confirm your identity again, you verify with Passkey or a code sent to your current bound email address; this does not replace your Portal session.

The available scopes are only `openid`, `profile`, and `email`:

- `openid` provides a stable account identifier (`sub`) and the basic identity-token details needed to verify sign-in (issuer, audience, timestamps, session identifier, and authentication method);
- `profile` uses the current username for both username and display name. It excludes invitation labels and real names;
- `email` returns the email address without asserting that the email is verified.

The Portal does not return roles, membership, departments, invitations, profile bio, avatar, authentication credentials, or Portal session credentials to applications, and does not issue refresh tokens. An application may use an access token only with the Portal's UserInfo endpoint.

The Portal stores application grants, authorized app sessions, authorization-code and access-token digests, logout delivery jobs, and unified identity audit records. An account can view authorized applications, data scopes, authorization time, and related session counts in the account center and revoke authorization; first-party apps whose first sign-in was completed under preauthorization are also listed. After revocation, the application's grant and authorized app sessions at the Portal become invalid; other applications and the Portal sign-in remain unaffected.

Registered applications process the personal information they receive independently under their own privacy policies. Signing out of the Portal does not guarantee that an application has cleared its local session; if it does not receive the back-channel logout notice or finish local sign-out, its local session may remain valid.

### 2.10 Project and activity covers

Project and activity cover uploads are controlled separately and are off by default. Where enabled, active members submitting projects and people authorized to edit activities may choose to upload a cover. Profile avatars remain limited to Portal presets. Speaker photo uploads are not supported.

Selection, cropping and preview take place on your device. When you submit, the browser sends the processed cover before saving the project or activity. The original file stays on your device. The Portal checks and re-encodes the image, stripping metadata such as location and camera details. It stores only the resulting image on a separate private data volume, not in a cloud image storage service. This does not obscure faces, names or contact details visible in the image.

The Portal records the uploading account, purpose, associated project or activity, upload request identifier, image identifier, file digest, format, dimensions, size, processing status and timestamps to check permissions, prevent duplicate submissions, limit abuse and clean up files. A successful upload does not mean that the project or activity was saved or made public. An image that is not linked to a project or activity cannot be viewed at its image address.

The Portal checks current permissions each time it serves an uploaded cover. Having the image address does not grant access:

- Only the submitter and authorized content administrators may view a new cover during review. Approval makes it public. Only the submitter may view a returned submission's new cover or a withdrawn project's uploaded cover for the period in Section 5.3. If a revision keeps the original cover, it remains public whether the revision is approved or returned.
- Only people authorized to manage an activity may view its draft cover. For other activities, current visibility settings and management permissions apply. Registration, an Activity Pass or a projection token alone does not grant access.

## 3. Purposes and bases

### 3.1 Purposes

The Portal processes personal information for the following purposes:

- provide public pages, theme, and language preferences;
- verify invited accounts and maintain sessions;
- deliver verification codes and limit resends and wrong attempts;
- manage membership, department affiliation, and system permissions and record operation audits;
- provide activity display, registration and waitlists, XCA Pulse check-in, personal activity records, and activity statistics, and store activity audits;
- receive, review, and display Showcase submissions and handle cancellations, returns, withdrawals, deletions, restorations, and resubmissions;
- provide unified identity sign-in to registered apps (with account consent for standard apps, and under the preauthorization rules in Section 2.9 for approved first-party apps);
- send logout notifications and maintain security audits;
- prevent abuse, unauthorized access, and other security risks;
- diagnose failures, verify deployments, and improve stability;
- comply with legal obligations.

### 3.2 Bases

Processing must have a lawful basis under applicable law, including consent, necessity to enter into or perform a contract to which the individual is a party, or compliance with statutory duties or legal obligations. Security operations and organization management are limited to what is necessary and must have an applicable lawful basis. For unified identity, standard apps rely on the account's consent on the confirmation page, while approved first-party apps without the `email` scope follow the preauthorization rules in Section 2.9; membership, permission, activity, and submission review management is limited to what is necessary for managing the organization, running activities, and security audits. Where processing requires consent, the Portal explains the processing and obtains consent on the relevant interface. You may withdraw consent.

### 3.3 Automated decisions

The Portal does not make automated decisions that produce legal or similarly significant effects and does not use personal information for advertising targeting.

## 4. Third parties and external resources

### 4.1 Recipients

| Recipient or host | Trigger | Information involved | Purpose |
| --- | --- | --- | --- |
| Mail provider | Requesting or verifying an email OTP | Recipient email address, verification email, delivery metadata | Deliver the verification code |
| PostgreSQL hosting environment | Accounts, authentication, membership, activities, submissions, and unified identity | Accounts, profiles, invitations, verification-code digests, session digests, rate-limit digests, membership and departments, role assignments, operation audits, activities, registration and attendance records, activity audits, Showcase submission and review records, cover upload records, application grants, and protocol records | Storage and security |
| Separate private data volume on the Portal backend | Uploading, retrieving and removing covers | Re-encoded cover files | Serve images under the permissions in Section 2.10 |
| Authorized applications | You approve the app or first sign in to a preauthorized first-party app | Stable account identifier; username under `profile`; email under `email` (excluded for preauthorization); session identifiers in logout notifications | Sign-in, identity recognition, and logout notification |
| External sites linked from activities and submissions | Opening online meeting links, activity materials, project previews, source links or other links | Network request information such as IP address, browser identifier, and referrer | Access external activity materials and projects |
| `cdn.jsdelivr.net` | Loading shared UI fonts | IP address, browser identifier, request URL, referrer | Font display |
| `fonts.googleapis.com` and `fonts.gstatic.com` | Loading footer quotation fonts | IP address, browser identifier, request URL, referrer | Font display |
| `assets.shenshijun.space` | Opening the About page | IP address, browser identifier, referrer | Banner images |
| Frontend hosting and backend proxy services | Requesting Portal pages or APIs | IP address, request metadata and content needed for forwarding, including covers uploaded or retrieved | Hosting, forwarding and security operations |
| GitHub | Clicking project, organization, license, or filing links | Processed by GitHub under its privacy policy | External destinations |

### 4.2 Sharing limits

The Portal does not use advertising, analytics, or social plugin scripts, does not sell personal information, and does not share personal information for cross-site advertising.

### 4.3 Unified identity and application authorization

The Portal provides unified identity only to registered applications that XCA has reviewed. Standard apps list their requested scopes on the confirmation page and receive an authorization code only after you approve. For an approved, preauthorized first-party app without the `email` scope, the Portal completes the first sign-in directly when no prior authorization record exists and reuses existing consent afterwards; additional scopes or a prior revocation still require confirmation. An application cannot expand its own scopes or choose on your behalf. You can revoke authorization at any time in the account center. Registered applications operate independently, and their admission, business permissions, and data retention are not controlled by the Portal.

### 4.4 Cross-border transfer and blocking requests

Servers for jsDelivr, Google Fonts, and GitHub may be located outside the People's Republic of China. When those resources load, your browser sends network identifier information to those hosts, which may constitute a cross-border transfer. Online meeting links, activity materials and Showcase preview and source links may also point to hosts outside the country. Opening a link sends a network request to the corresponding host.

Uploaded covers are served from the Portal's own origin. The Portal does not automatically load external cover addresses from older activity records. Other external fonts or images may still load automatically on the first visit. XCA must verify the recipients, processing locations and cross-border transfer conditions under applicable law; processing that requires an assessment, notice or separate consent must meet those requirements before it takes place. You can block third-party font or image requests through browser settings or extensions; this affects display but not the main functions of public pages and account authentication.

## 5. Retention

### 5.1 Authentication, account, and administration records

| Data | Period |
| --- | --- |
| Sessions | 24 hours by default, counted from sign-in (not extended by activity); invalid after sign-out or account suspension |
| Verification-code flow | 10 minutes; at most 5 wrong attempts per flow; resend to the same email at least 60 seconds apart |
| Invitations | 7 days by default; configurable from 1 microsecond to 8760 hours (1 year) |
| Email verification and source rate limits | Reset every 15 minutes for email verification and source rate limits; reset every 5 minutes for activity check-in failure limits; expired records are removed by operations |
| Account and invitation records | While the account exists; deleted or anonymized after a deletion request is processed |
| Profile | While the account exists, including real name, academic details, bio, and avatar; deleted or anonymized after a deletion request is processed |
| Membership and department affiliation | While the account exists; change history is retained as required for membership management |
| Role assignments and operation audits | Retained for the period required for security audit, dispute handling, or legal obligations; not automatically deleted with the account |
| Passkey credentials | Valid until revocation or account deletion; revocation records are retained as required for security audit |
| TOTP credentials | Pending enrollments expire after 10 minutes and are periodically cleared. Confirmed credentials are retained until removal or account deletion. |
| Step-up proof | Short-lived; invalid once used, expired, or after sign-out |

### 5.2 Logs and backups

| Data | Period |
| --- | --- |
| Access and network security logs | 6 months; no request bodies, verification codes, invitation codes, check-in codes, session credentials, or email bodies |
| Other operational logs | 30 days; no request bodies, verification codes, invitation codes, check-in codes, session credentials, or email bodies |
| Backups | 30-day rolling retention |

### 5.3 Activity and Showcase records

| Data | Period |
| --- | --- |
| Activity content (including speaker names and agendas), organizers, registration and waitlist records | Retained for the period required for activity management, security audit, dispute handling, or legal obligations; not automatically deleted with the account |
| Check-in sessions and verification records | Retained for the period required for activity management, security audit, dispute handling, or legal obligations; deleting a check-in checkpoint does not delete existing sessions or attendance records |
| Attendance records and revocation history | Retained for the period required for activity management, security audit, dispute handling, or legal obligations; new entries can only be added, and records are not directly deleted |
| Projection tokens and export records | Projection tokens last 8 hours by default and stop working if they expire, are replaced, the activity's visibility is narrowed, the activity ends, is cancelled, or is archived, or the admin who created them loses permission; token digests and export records are retained as required for security audit |
| Showcase submissions | Submissions stay in Trash for up to 30 days. Content administrators may permanently delete withdrawn projects, including those still in Trash. Until permanent deletion or expiry, the submitter can restore a submission in Trash to its prior nonpublic state or permanently delete it. On permanent deletion or expiry, the Portal clears the content of that submission and the versions it superseded and schedules unshared images for deletion. Other submissions are retained as needed for display, review, security audits, disputes or legal obligations. When a personal information deletion request is processed, submissions are deleted or anonymized and published content is withdrawn. |
| Showcase action and review records | Retained independently of submission content as needed for review, security audits, disputes or legal obligations |
| Temporary covers | Processing times out after 5 minutes by default. A processed image expires if not linked to a project or activity within 1 hour, including when the upload succeeds but saving fails. Timed-out, failed, abandoned or expired uploads are scheduled for deletion. |
| Linked covers | New covers on returned or cancelled submissions and uploaded covers on projects withdrawn by their submitters are kept for 30 days. Administrator withdrawal starts a 7-day period instead. Unexpired covers are kept until the submission expires in Trash or is permanently deleted, or for at least 30 more days after restoration. Expired covers become inaccessible, are scheduled for deletion and cannot be restored. When a project cover replacement is approved or an activity cover replacement or removal is saved, access to the old uploaded cover ends immediately and deletion is scheduled. |
| Cover upload records | After file deletion, only records necessary for review, duplicate prevention, disputes or legal obligations are retained, and only for as long as needed. |

### 5.4 Unified identity records

| Data | Period |
| --- | --- |
| Authorization requests and logout confirmations | 5 minutes; removed after expiry |
| Authorization codes | 60 seconds, single use |
| ID Tokens and Access Tokens | 5 minutes; the database stores access-token digests, while ID Tokens are signed tokens |
| Application grants and revocation records | While the account exists; revocation records are retained as required for security audit |
| Authorized app sessions | Linked to the Portal session; retained for 24 hours after revocation for logout notification and cleanup |
| Logout delivery jobs | 24 hours after delivery; 30 days after failure |
| Unified identity audit | Retained for the period required for security audit, dispute handling, or legal obligations |

### 5.5 Expiry and deletion

Records past their periods are no longer used for authentication, authorization, activity check-in, or rate-limit decisions, and database cleanup follows operational schedules. Ending access to a cover and deleting the file are separate steps. Failed deletions are retried. Preservation for a dispute or legal obligation lasts only as long as required and does not restore visibility.

Backups rotate as described in Section 5.2. Ending access does not immediately erase backup copies. Before restoring access after a backup recovery, the database and private data volume must be reconciled. Missing, expired, withdrawn and pending-deletion covers must be checked against current permissions and deletion requests.

After account deletion, records required for security audit, dispute handling, or legal obligations may be retained for the necessary period. Activity registration, attendance, review, and audit records are not automatically deleted with the account and are handled under Section 5.3. Account deletion also revokes application grants and authorized app sessions.

## 6. Security

### 6.1 Transport and sessions

The Portal uses TLS for transport. Production session cookies use `Secure`, `HttpOnly`, and `SameSite=Lax` without `Domain`. The database stores session credential digests. The unified identity confirmation cookie uses the same attributes and stores only a digest linked to a temporary random ID.

### 6.2 Credentials and logs

Verification codes use HMAC with a key version. Rate-limit subjects use HMAC digests generated with a separate key. Passkey stores only the public-key credential and signature counter; unified identity client credentials store only SHA-256 digests, and signing private keys are encrypted with a separate key. Check-in verification records store only dynamic QR token digests and HMACs of manual codes, and projection tokens store only digests. Logs exclude request bodies and authentication credentials, and protocol endpoints do not log complete URLs, authorization codes, tokens, or cookies. Database and mail credentials are injected by the deployment environment and are not committed to the repository. Authentication writes use same-origin checks and temporary operation IDs so cancelled requests cannot take effect late.

### 6.3 Vulnerability reporting

No system can guarantee absolute security. Report security issues through the private channels in the [organization security policy](https://github.com/XAUFE-CA/.github/blob/main/SECURITY.md); do not disclose vulnerability details or personal information in a public issue.

## 7. Rights

### 7.1 Scope of rights

Under applicable law, you have the right to access, copy, correct, supplement, delete, withdraw consent to, restrict, or object to the processing of your personal information, and to complain.

### 7.2 How to make a request

Self-service account deletion is not currently available. Requests to access, copy, correct or delete personal information, withdraw consent or exercise other rights may be sent by email under Section 10. The account center also provides access to view and revoke authorized applications and to view your own activity records. XCA processes requests promptly as required by law after verifying identity and communicates the outcome. To protect accounts and other people's information, XCA may request additional verification. XCA may refuse a request where law requires retention or where the request would harm the lawful rights of others, and will explain the reason.

To correct or remove a speaker name or withdraw consent to display it, email the address in Section 10 with the activity name and page URL, identifying the speaker or agenda item concerned.

To request removal or deletion of a cover, email the address in Section 10 with the project or activity name, page address and request. You do not need to send the original image. After verification, XCA stops displaying the cover or schedules deletion as appropriate. Older public static images require separate removal of the source file and clearing of caches. Withdrawing a project does not automatically delete those files. The Portal cannot recall copies that others have downloaded.

### 7.3 Deletion and backups

After account deletion, account, profile, authentication records, application grants, and authorized app sessions are deleted or anonymized. Backup copies are deleted within the 30-day rotation period. Activity registration, attendance, review, and audit records are not automatically deleted with the account and are retained or handled under Section 5.3. Other records required for security audit, dispute handling, or legal obligations may be retained for the necessary period.

### 7.4 Withdrawal of consent

Withdrawing consent does not affect processing before the withdrawal. Withdrawing application authorization invalidates the relevant grant, authorized app sessions, and access tokens; it does not necessarily delete previously received information or terminate the application's local sessions. Other features that rely on consent may no longer be available.

### 7.5 Complaints

If you believe the processing of your personal information infringes your rights, you may complain to cyberspace administration, market regulation, and other authorities.

## 8. Minors

### 8.1 Children under 14

The Portal serves a university computing community and is not directed to children under 14. A child under 14 must obtain consent from a parent or other guardian before using the Portal or providing personal information. If XCA learns that it has collected personal information from a child under 14 without guardian consent, XCA will delete the data.

### 8.2 Users aged 14 to 18

Users aged 14 or older but under 18 should use the Portal with guardian guidance.

## 9. Changes

### 9.1 Revision dates

This Policy uses the last revision date as its version and displays that date on the page.

### 9.2 Material changes

Material changes include changes to processing purposes, information types, authentication methods, application authorization scopes, sharing recipients, or retention periods. Before a material change takes effect, the Portal provides a prominent notice; where law requires renewed consent, the Portal obtains it separately.

The updated Policy applies from the effective date shown. Continued use of the Portal does not replace consent required by law.

## 10. Contact

### 10.1 Contact email

For personal information requests, account deletion, minor protection, and questions about this Policy, email [me@shenshijun.space](mailto:me@shenshijun.space).

### 10.2 Private communication

Provide necessary information through a private channel. Do not disclose email addresses, verification codes, invitation codes, session information, or identity documents in public issues, discussions, or comments.
