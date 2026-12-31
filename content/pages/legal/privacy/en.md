---
document: privacy
locale: en
title: Privacy Policy
description: How XCA Portal processes personal information in public browsing, accounts and authentication, the account center, membership and permissions, activity registration and check-in, Showcase submissions, unified identity authorization, and external resource requests.
updated: "2026-12-31"
status: effective
---

::ui-card{as="section" surface="auto" data-testid="legal-summary"}

## TL;DR · At a Glance

- **What we collect:** Public browsing generates necessary network and security logs; invited accounts also involve email addresses, profiles, authentication and membership records; joining activities or submitting to the Showcase adds registration, check-in, submission and review records.
- **Activities and submissions:** Only signed-in active members with access to an activity see speakers' full names. A valid projection token lets a device display check-in information even for a restricted activity without signing in, but not individual attendance records. QR scanning runs locally without uploading images or collecting location, facial data or device fingerprints. Cover uploads are off by default. Activity covers follow access rules. Projects, author handles and covers become public after approval.
- **How we use it:** For running the Portal, authentication, managing the organization, running activities and security audits. We do not use it for advertising, profiling or personalized recommendations, or sell personal information.
- **Authentication security:** The Portal does not process account passwords or receive Passkey private keys or biometric data. Signing out leaves ordinary terminal output and command history in the current tab.
- **Applications and third parties:** Where unified identity is enabled, apps can reuse valid grants. Approved first-party apps without email access may also skip confirmation on first authorization. Mail, hosting, automatically loaded external fonts and links you open may involve personal information.
- **Retention and rights:** Retention varies by record. You can revoke app access and manage submissions in the account center. By email, you can request access, copies, corrections, deletion or, where legal conditions are met, transfer of your personal information.

This summary helps you understand the Policy. It does not replace the full text below or limit your rights under applicable law.
::

## 1. Scope and controller

### 1.1 Scope

This Policy applies to XCA Portal (the "Portal"), including public pages, the browser terminal, Activity Center, Showcase, accounts and authentication, the account center, membership and department management, Administration, unified identity (OIDC) authorization and related operations.

### 1.2 Controller

The Portal is operated by XCA (XAUFE Computer Association). XCA is the controller of personal information under this Policy.

### 1.3 External sites and applications

Operators of connected apps and external sites linked from the Portal, activities or submissions follow their own privacy policies when processing information independently.

### 1.4 Service boundaries

The Portal does not offer advertising, profiling, personalized recommendations, public registration or paid features. The Showcase has no comments, direct messages or general file uploads. Accounts, membership, department affiliation and system permissions are separate. Sections 2.4, 2.5 and 2.9 cover activities, submissions and app authorization respectively.

## 2. Information processed

### 2.1 Public browsing and security operations

Public pages, public activities and published projects require no sign-in. Edge, hosting, proxy and backend services process source IPs and request metadata. Proxy access logs record time, normalized path without query parameters, HTTP status, bytes and duration. Deployment settings determine whether they include the source IP. Logs are not used for advertising or profiling and exclude request bodies, verification, invitation and check-in codes, session credentials and email bodies.

To prevent abuse, the server identifies source IPs from trusted proxy information. Database rate-limit records contain a scope, a subject HMAC digest generated with a separate key, a time window and a count. Cover uploads also have per-account limits on recent and outstanding uploads. The Portal counts uploaded bytes separately by source IP HMAC digest and across the site. These rate-limit records do not store raw IPs. Activity check-in also keeps short-lived counts in server memory by source IP (the first 64 bits for IPv6) or account ID and clears them when idle.

### 2.2 Accounts, authentication, and profiles

Accounts require an invitation. Sign in with a code sent to your bound email or, where enabled, an enrolled authenticator app (TOTP), a Passkey or a linked GitHub or QQ account. Changing your email requires verification of both addresses. The Portal does not process account passwords or offer password recovery or third-party OIDC sign-in. Passkey verification takes place on your device. The Portal receives no private keys, fingerprints, facial images or other biometric data.

| Data | Source | Purpose |
| --- | --- | --- |
| Email address | Invitation, sign-in, or sign-in email change request | Identify the account, deliver verification codes, and serve as the sign-in address |
| Username and invitation label | Both are optional on invitations. A missing username is randomly generated. | The terminal, activity passes and authorized apps use the current username. After a membership invitation is activated, directory and role candidate searches may also match the internal label until initial profile setup replaces it with the username. |
| Real name and academic details | Required at first sign-in after activating a membership invitation. All accounts must provide college, major, entry year and class to save a profile, even for a bio or avatar change. Changing only the sign-in email is exempt. | Maintain your profile without determining membership. Authorized staff can see real names in the directory, member details, role candidates and speaker search. Section 2.4 covers activity lists. Activities exclude academic details. Neither field is used for terminal display or app authorization. |
| Bio and avatar | Users may write a bio and choose a preset avatar. | Display the profile in the account center |
| Account status and timestamps | Server records | Determine account availability, audit, and security |
| Invitation records | Administrator creates an invitation | Bind the target email and invitation preset, activate the account, revoke and expire the invitation, and associate the original role assignments used for approval; the database stores only the invitation token digest |
| Verification-code flow | Sign-in, activation, reauthentication, or sign-in email change request | Verify the email and limit resends and wrong attempts; verify the current and new email addresses separately when changing email; stores the HMAC digest of the code and the key version |
| Session records | Successful sign-in | Keep the user signed in and record the sign-in method and email verification time (for administrative actions that require reconfirmation); the database stores only a SHA-256 digest of the session credential, not the original |
| Step-up proof | Sensitive administrative operations or unified identity reauthentication | Records the account, session, purpose, target, verification method, and expiry for a one-time confirmation that the action is yours; invalid once used, expired, or after sign-out |
| Authentication operations and reversal records | Verification, sign-out or management of Passkeys or linked accounts | Record a random operation ID, type, status and time to prevent cancelled requests from taking effect and verify reversals. Sign-in verification also records a session digest. Management operations record the initiating session digest and the credential or link record ID. |
| Passkey credentials | Registered under Security | Store a random account identifier, public-key credential, signature counter, backup and user-verification states, label, and registration, use and revocation times for passwordless sign-in and credential management |
| TOTP credentials | Enrolled in account security | Store the encrypted shared secret, enrollment time, last accepted time step and recovery code digests for sign-in, step-up verification, replay prevention and removal. The browser creates the setup QR code locally. |
| GitHub sign-in | You choose to link or sign in with GitHub | Identify the link by the numeric account ID returned by GitHub and record when you linked and last signed in. The Portal extracts only this ID from public profile data. It does not match email addresses or usernames or store authorization codes, access tokens or other GitHub profile data. |
| QQ sign-in | You choose to link or sign in with QQ | Store the website application ID (AppID), your QQ identifier for that application (OpenID) and when you linked and last signed in. Although QQ's default permission includes basic profile access, the Portal does not request your profile, read your nickname, avatar or QQ number, or store authorization codes, access tokens or refresh tokens. |
| Third-party sign-in authorization flows | When you choose GitHub or QQ to sign in, link or unlink | Temporarily store the provider, app ID (GitHub OAuth App or QQ AppID), callback URL, random state and browser-binding digests, external account identifier, linked account, session or binding, and a one-time result digest to bind the callback to the initiating browser and complete the operation once; valid for up to 5 minutes from initiation, deleted on success and cleared on schedule after expiry. |

The Portal does not store plaintext verification codes, invitation credentials, or session credentials. Email addresses, invitation codes and verification codes entered through authentication flows do not enter terminal history, terminal output or Portal application logs; information entered manually in ordinary commands may enter history.

### 2.3 Membership, department, and permission records

Authorized XCA staff maintain the following records. Accounts cannot apply for or change them directly:

- membership: membership status, join time, and status-change history;
- department affiliation: department, assignment time, and end time;
- role assignments: role, scope, grant and revocation operator, reason, and time;
- operation audit: target, before and after states, reason, operator, source, and time for membership, department, role, invitation, and account-disable operations.

Authorized administrators see partially masked email addresses in the invitation list and invitation details. The member directory and member details do not return email addresses. Operation audit records can only be added to; they cannot be edited or deleted through the Portal interface.

### 2.4 Activity registration, check-in, and personal activity records

The Activity Center offers browsing and registration by visibility (public, signed-in accounts, or active members) and eligibility (signed-in accounts or active members). Activity administrators and organizers can edit the title, summary, cover, categories, speakers, agenda, location, online link, resource links (up to 30 HTTPS links), and recap. Online links follow display rules; see Section 2.10 for covers.

Each activity may list up to 24 speakers with a name (1–80 characters), role or title (up to 100 characters), and bio (up to 300 characters). Editors must explain who will see the information and obtain the speaker's consent first. When an administrator with directory access selects an active member, the editor fills in their real name or, if absent, their username. It does not fill in the department, title, or bio. Saved speaker names are part of the activity and do not automatically change when a profile is edited.

Only signed-in active XCA members with access to an activity see speakers' full names. Guests and accounts without active membership see only surnames, with asterisks for the rest. If the surname cannot be determined, only asterisks appear. Accepting an invitation or registering for an activity does not by itself grant access to membership or attendance lists.

For external viewers, the Portal masks exact matches of speaker names and member profile names in titles, descriptions, speaker bios, agendas, recaps and other text. It hides links where it detects those names. This automatic check covers only names of at least 2 characters. Editors must still review single-character names, spelling variants, images and external materials manually.

Eligible accounts may register or join the waitlist while registration is open. The Portal processes the following activity records:

| Data | Source | Purpose |
| --- | --- | --- |
| Registration and waitlist records | Registration, cancellation, or administrator and organizer adjustments (including manual registration) | Record account, activity, status, waitlist order, and status times, plus reason and operator for manual registration or adjustment. Manual registration allows up to 50 accounts per batch, ignores the self-service window, and still follows published status, capacity, waitlist order, and eligibility |
| Activity organizer records | Activity administrator assignment or revocation | Identify accounts that may manage the activity and store the operator and time of assignments and revocations |
| Check-in sessions and verification records | An activity administrator or authorized organizer sets checkpoints and opens check-in | Store check-in checkpoints, code rotation intervals, session state, random salt, dynamic QR token digests, and HMAC digests of manual codes (never plaintext) to verify check-in codes |
| Attendance records | Account QR scan, code entry, or manual check-in by an administrator or authorized organizer | Record account, activity, checkpoint, method, late flag, time, recorder, and override or revocation reason and time. Manual check-in allows up to 50 accounts per batch. Append-only; revocation keeps the original record |
| Activity audit and export records | Activity management, registration adjustment, check-in control, manual check-in and revocation, and export | Store the operator, source, activity, target, before and after states, reason, and time, as well as the export type, row count, and time for security audit, statistics, and dispute handling |

- Self-service check-in uses only dynamic QR codes or 6-character manual codes with no step-up verification; administrators or authorized organizers may record manual check-ins. History and exports may retain legacy enhanced method markers (`qr_passkey`, `code_passkey`, `qr_totp`, `code_totp`), which do not mean those methods are still offered. QR tokens travel in the URL `#` fragment and are cleared on read, then checked and rate-limited by the server. Check-in collects no GPS, location, facial data, or device fingerprints.
- Only when you open the camera or pick an image does the browser load the QR scanner and read the code locally on your device—camera frames and images are never uploaded. If the camera is unavailable, access is declined, or the code cannot be read, you can use a manual code where the organizer allows it. Browser settings control camera permission, and declining it does not affect other check-in methods.
- Activity administrators and authorized organizers see usernames and real names in organizer, registration and attendance lists and candidate searches for the activities they manage. These exclude email and academic details. Searches also show membership, eligibility, registration and attendance status. Reasons for registration adjustments and manual check-ins are for administration and audit, not shown to participants.
- Manual registration requires a reason but no step-up verification. The operator completes step-up verification for the selected accounts when recording attendance and for the specific attendance record when revoking it. Participants need not verify. Exports contain usernames, participation records and notes, not profile name fields, email or academic details. The masking rules above apply to titles and notes. Each export is logged.
- Activity administrators and authorized organizers can generate projection links. A device with a valid projection token can retrieve the activity title, categories, times, location, checkpoint, current rotating QR and manual codes, and aggregate counts without signing in, even for activities restricted to signed-in accounts or active members. Projection does not provide participant lists or individual attendance records.
- The projection token is shown only once when generated. It travels in the URL `#` fragment and is cleared from the address bar once read. The database stores only a digest. The token lasts 8 hours by default and stops working on expiry, replacement, narrower activity visibility, activity completion, cancellation or archiving, or loss of permission by its creator.
- An account can view its own Activity Pass and Activity Passport in the account center. If membership is suspended or ended, existing passes and past participation records are kept and are not deleted as a result.

### 2.5 Showcase submissions and review

You need an active account and active membership to submit to the Showcase. Once approved, the project and its author handle become public, but the reviewer does not. The public API also provides the original submission ID, the submission time of the current version and, when a revision replaces the original, the revision ID. Submission time is distinct from the release date the submitter provides.

The handle defaults to your username. You can choose an alias instead. The Portal masks exact matches of member profile names and older credits outside the current format in public text. It hides links where it detects those matches without changing the original submission. Automatic matching covers strings of at least 2 characters. A handle that fails the format check, including after masking, appears publicly as “XCA member”.

| Data | Source | Purpose |
| --- | --- | --- |
| Submission content | Entered by the user on the submission page | Store the project name, author signature (up to 40 characters), category, description, tags, preview source and link, source repository link, optional image identifier or site cover path, release date, version, device requirements, and changelog for review and public display |
| Submission records | Recorded by the server when a submission is sent | Associate the submitting account, a request ID that prevents duplicate submissions, submission time, status, and submission content to show your own submissions and support review |
| Review records | Content administrator approves, returns, or withdraws a project | Store the reviewer account, decision, reason, and time; returning and withdrawing require a reason that is shown to the submitter |
| Submitter actions | Submitter cancels a pending submission or revision, withdraws a project, moves it to Trash, restores it, or confirms permanent deletion from Trash | Store the submitter account, action type, submission ID and time. Moving to Trash and restoring require no reason. Author-confirmed permanent deletion requires entering the exact project name, but requires neither a reason nor step-up verification |
| Permanent deletion by a content administrator | A content administrator confirms each withdrawn project and completes step-up verification | Store the administrator account, submission ID, reason for deletion and time for security audits and dispute resolution |

- To identify the correct project, content administrators can see the submission ID, project name, version, author display name and submission time of withdrawn projects eligible for permanent deletion.
- In Administration, content administrators use “Review projects” to review submissions and “Content audit” to check reviews, author actions, permanent deletion and automated cleanup. Each record has an event ID, which is not a separate column. The list shows the action, time, submission ID, original submission ID if different, actor's account ID and reason. Automated cleanup has no actor. The list excludes project content and reasons flagged as containing sensitive information such as credentials or email addresses.
- Before you submit to the Showcase, the draft stays in page memory and is cleared when you sign out, switch accounts, or close the page. Submissions do not upload source files. A cover uploaded during submission is kept temporarily even if the submission fails to save (Sections 2.10 and 5.3). The reviewer is determined by the current session and cannot be chosen by the browser or submitter.
- When a published project is revised, the Portal links its submissions and retains submission and review records so the submitter can view past submissions and content administrators can compare versions during review. Unless withdrawn, the original remains public during review and if the revision is returned. Only an approved revision replaces it.
- When a submitter or content administrator withdraws a project, the Portal immediately ends public display, automatically returns any pending revision, and retains the records. If the submitter resubmits a project they withdrew, reviewers can compare the original content but cannot see the original cover. Section 5.3 governs retention of the original uploaded cover.
- Section 4.1 covers external links in project details, submission previews and review details.

### 2.6 Browser storage

The Portal does not use third-party advertising or analytics cookies. The storage below supports page functions, authentication security, unified identity authorization, and notice display.

| Name | Type and lifetime | Purpose |
| --- | --- | --- |
| `__Host-xca_session` | Cookie, 24 hours by default | Maintain the sign-in session; production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain` |
| `__Host-xca_oidc` | Cookie, 5 minutes | Stores a temporary ID during application authorization or sign-out confirmation, invalid after confirmation; production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain` |
| `__Host-xca_github` | Cookie, 5 minutes | Match the callback to the initiating browser and, if applicable, carry the ID of a pending app authorization request. Production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain`. |
| `__Host-xca_github_verify` | Cookie, 5 minutes by default, up to 15 minutes | Remember recent verification in this session only for managing your GitHub link. Production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain`. |
| `__Host-xca_qq` | Cookie, 5 minutes | Match the QQ callback to the initiating browser and, if applicable, carry the ID of a pending app authorization request. Production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain`. |
| `__Host-xca_qq_verify` | Cookie, 5 minutes by default, up to 15 minutes | Remember recent verification in this session only for managing your QQ link. Production requires `Secure`, `HttpOnly`, `SameSite=Lax`, and no `Domain`. |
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

The SMTP provider receives the information in Section 4.1 to deliver the code, expiry and security tips in plain text and HTML. The HTML version embeds the association mark and uses no external images, fonts or links. Delivery failure logs exclude the code, recipient address and message body.

### 2.8 Terminal, clipboard, and tabs

The current tab's session storage keeps ordinary terminal output, command history, the current directory and background. They return after a refresh and are deleted when the tab closes. For `login`, the terminal records only the command name without arguments, not what you enter during authentication. Signing out or switching accounts removes identity-related output but leaves ordinary output and command history. `clear` clears only output. `xca history clear` clears only command history. On shared devices, clear both or close the tab.

Unsubmitted drafts and input remain in page memory. When you paste, the Portal reads the clipboard into terminal input without saving a separate copy. Whether it enters history depends on the command and input type. Same-origin tabs only broadcast notices that sign-in status, profile, Passkey list or permissions may have changed. They do not transmit session credentials or profile content.

### 2.9 Unified identity and application authorization

Where unified identity is enabled, the Portal acts as an identity provider (OIDC). Each app must be reviewed and registered by XCA as a server-side (confidential) client, use the authorization code flow with PKCE S256 and exchange the code on its own server. When confirmation is required, the page shows the app's name, description, current account and requested scopes so you can allow or decline access.

If you are signed in to the Portal, do not need to reauthenticate and the app does not require fresh confirmation, the Portal can skip the confirmation page in two cases:

- **Reusing a grant:** A valid grant covers every scope requested. This applies to all registered apps, including standard apps.
- **First sign-in without confirmation:** There is no record of a grant for your account and this app, not even a revoked grant. XCA's operations team must have explicitly approved the first-party app for preauthorization. It cannot register `email` and can receive only the registered `openid` and `profile` information it requests.

You must confirm requests beyond an existing grant and the first new authorization after revocation. An app cannot confirm for you. If reauthentication is required, you can use a Passkey or a fresh code sent to your current sign-in email without replacing your Portal session. If an app requests no interaction, authorization fails whenever sign-in, reauthentication or confirmation is needed.

The available scopes are only `openid`, `profile`, and `email`:

- `openid` provides a stable account identifier (`sub`) and the basic identity-token details needed to verify sign-in (issuer, audience, timestamps, session identifier, and authentication method);
- `profile` uses the current username for both username and display name. It excludes invitation labels and real names;
- `email` returns the email address without asserting that the email is verified.

The Portal does not return roles, membership, departments, invitations, profile bio, avatar, authentication credentials, or Portal session credentials to applications, and does not issue refresh tokens. An application may use an access token only with the Portal's UserInfo endpoint.

The Portal stores grants, authorized app sessions, digests of authorization codes and access tokens, logout jobs and audit records. The account center lists authorized apps, including first-party apps authorized without confirmation, scopes, grant times and linked session counts. You can revoke access at any time without affecting other apps or Portal sign-in. Section 7.4 explains what becomes invalid.

App operators determine admission, features and retention. After Portal sign-out, an app that missed the back-channel logout notice or has not finished cleanup may still have a local session.

### 2.10 Project and activity covers

Project and activity cover uploads are controlled separately and are off by default. Where enabled, active members submitting projects and people authorized to edit activities may choose to upload a cover. Profile avatars remain limited to Portal presets. Speaker photo uploads are not supported.

Selection, cropping and preview take place on your device. When you submit, the browser sends the processed cover before saving the project or activity. The original file stays on your device. The Portal checks and re-encodes the image, stripping metadata such as location and camera details. It stores only the resulting image on a separate private data volume, not in a cloud image storage service. This does not obscure faces, names or contact details visible in the image.

The Portal records the uploading account, purpose, associated project or activity, upload request identifier, image identifier, file digest, format, dimensions, size, processing status and timestamps to check permissions, prevent duplicate submissions, limit abuse and clean up files. A successful upload does not mean that the project or activity was saved or made public. An image that is not linked to a project or activity cannot be viewed at its image address.

The Portal checks current permissions each time it serves an uploaded cover. Having the image address does not grant access:

- Only the submitter and authorized content administrators may view a new cover during review. Approval makes it public. Only the submitter may view a returned submission's new cover or a withdrawn project's uploaded cover for the period in Section 5.3. If a revision keeps the original cover, it remains public whether the revision is approved or returned.
- Only people authorized to manage an activity may view its draft cover. For other activities, current visibility settings and management permissions apply. Registration, an Activity Pass or a projection token alone does not grant access.

## 3. Purposes and bases

### 3.1 Purposes

Section 2 describes how each type of information is used. The main purposes are to:

- provide public pages, theme and language preferences, verify accounts, deliver codes, maintain sessions and limit abuse;
- manage membership, departments, permissions and operation audits;
- run activities, registration, waitlists, XCA Pulse check-in, activity records and statistics;
- manage submissions, review, publication, withdrawal, deletion and restoration;
- provide authorized sign-in and logout notifications;
- prevent unauthorized access, troubleshoot, verify deployments, audit security and meet legal obligations.

### 3.2 Bases

Processing personal information requires a lawful basis, such as your consent, necessity to enter into or perform a contract with you, or necessity to fulfil statutory duties or legal obligations. Processing for membership, permissions, activities and submission review is limited to what is needed to manage the organization, run activities and conduct security audits.

Preauthorization under Section 2.9 only determines whether the confirmation page appears. Operational approval is not itself a lawful basis for processing personal information. Where consent or separate consent is required by law, XCA must inform you and obtain that consent before processing, even when sign-in skips confirmation. You may withdraw consent under Section 7.

### 3.3 Automated decisions

The Portal does not make automated decisions that produce legal or similarly significant effects and does not use personal information for advertising targeting.

## 4. Third parties and external resources

### 4.1 Recipients

When the reverse proxy template's `Referrer-Policy: no-referrer` is in effect, external requests do not carry the Portal page URL.

| Recipient or host | Trigger | Information involved | Purpose |
| --- | --- | --- | --- |
| Mail provider | Sending an email OTP; the Portal verifies the code | Recipient email address, verification email, delivery metadata | Deliver the verification code |
| PostgreSQL hosting environment | Accounts, authentication, membership, activities, submissions, and unified identity | Accounts, profiles, invitations, code/session/rate-limit digests, operation and compensation records, TOTP credentials, membership and departments, roles and audits, activity registration and attendance, submissions and reviews, cover records, app grants, and protocol records | Storage and security |
| Separate private data volume on the Portal backend | Uploading, retrieving and removing covers | Re-encoded cover files | Serve images under the permissions in Section 2.10 |
| Authorized applications | Confirmation, reuse of a grant, first sign-in under preauthorization or logout notification | Stable account identifier; username under `profile`; email under `email` (excluded for preauthorization); session identifiers in logout notifications | Sign-in, identity recognition, and logout notification |
| External sites linked from activities and submissions | Opening online links, activity resources, previews, or source links | IP address, browser identifier, and other network details | Access external resources and projects |
| `cdn.jsdelivr.net` | Browser automatically requests shared UI fonts | IP address, browser identifier, request URL and time | Font display |
| `fonts.googleapis.com` and `fonts.gstatic.com` | Automatic preconnection and footer font requests on page load | IP address on preconnection; resource requests also include browser identifier and request URL | Font preconnection and display |
| `assets.shenshijun.space` | Direct banner display on About, or server fetch for clipboard copy | Direct display sends browser IP and identifiers; copy sends a server request | Banner display and clipboard relay |
| Frontend hosting and content delivery, reverse proxies, and backend proxies | Requesting pages, static assets, or APIs | IP, request metadata, and forwarded content (including covers) | Hosting, public static caching and proxying (no caching of APIs or private responses) |
| GitHub | You choose to link or sign in with GitHub | IP address, browser information, GitHub sign-in status, app ID, callback URL, random request identifier and authorization checks, potentially processed abroad. The Portal does not send your Portal email, username or session credentials. | Verify the GitHub account and return the authorization result |
| Tencent (QQ Connect) | You choose to link or sign in with QQ | IP address, browser information, QQ sign-in status, app ID, callback URL, random request identifier and authorization checks. The Portal does not send your Portal email, username or session credentials. | Verify your QQ account and return its OpenID for this website application |
| GitHub | Clicking project, organization, code license, security policy, or contribution links | IP, browser identifier, and network details processed under GitHub's policy | Project and code license links |
| `creativecommons.org` | Clicking the footer content license link | IP and browser identifier | View the CC BY-NC-SA 4.0 license |
| `beian.miit.gov.cn` | Clicking the footer ICP filing link | IP and browser identifier | Look up filing details |
| `shenshijun.space` | Clicking the footer author link | IP and browser identifier | Visit the author's site |

### 4.2 Sharing limits

The Portal does not use advertising, analytics, or social plugin scripts, does not sell personal information, and does not share personal information for cross-site advertising.

For providers processing data on XCA's behalf, such as mail and hosting services, XCA must agree on the purpose, duration, methods, data categories and safeguards and supervise compliance. Before providing personal information to another controller that independently decides why and how to process it, XCA must disclose the recipient's name, contact details, purposes, methods and data categories as required by law and obtain separate consent where required.

### 4.3 Unified identity and application authorization

Section 2.9 sets out the authorization rules. Apps cannot expand their own scopes. Email the address in Section 10 to ask who operates an app, how to contact them and how to exercise your rights.

### 4.4 Cross-border transfer and blocking requests

On your first visit, even without clicking an external link, your browser may request fonts or images from servers outside the People's Republic of China and send the network information listed in Section 4.1. For details and requests concerning font services:

- Volentio JSD Limited operates jsDelivr. See its [Privacy Policy](https://www.jsdelivr.com/terms/privacy-policy) or email [legal@jsdelivr.com](mailto:legal@jsdelivr.com).
- Google LLC and its affiliates provide Google Fonts. See the [Google Fonts privacy FAQ](https://fonts.google.com/faq#privacy) or submit a request through [Google's privacy contact channel](https://support.google.com/policies?p=privpol_privts&hl=en).

The Portal serves uploaded covers from its own origin and does not automatically load external cover addresses from older activity records. Clicking links to GitHub, Creative Commons, the author's site, online activities, activity resources, project previews or source code takes you to sites that may also be hosted abroad.

Before providing personal information abroad, XCA must verify the recipient and processing location, disclose the recipient's name, contact details, purposes, methods, data categories and procedures for exercising your rights with the recipient, and meet applicable assessment and separate consent requirements. You can email the address in Section 10 or block external fonts and images in your browser or an extension. Blocking requests may affect appearance but not the main functions of public pages or account authentication. It does not replace XCA's legal obligations.

## 5. Retention

### 5.1 Authentication, account, and administration records

| Data | Period |
| --- | --- |
| Sessions | Valid 24 hours by default (not extended) and end on expiry, sign-out, or suspension. Expired session rows are not physically deleted on a schedule, no longer pass authentication, and follow operations cleanup or deletion requests |
| Verification-code flow | 10 minutes; at most 5 wrong attempts; at least 60 seconds between resends to one email; expired rows are cleared in batches every 5 minutes |
| Invitations | Valid for 7 days by default; configurable from 1 microsecond to 8760 hours (1 year) |
| Security rate limits and quotas | Windows range from 1 minute to 1 hour (5 minutes for check-in, 15 for email and source). Mail requests and deliveries also count per UTC day or month. Expired rows clear every 5 minutes or during checks. |
| Cover upload bytes | Counted per source and site-wide in 10-minute windows. Cleanup removes counters once 20 minutes have elapsed since the window started. |
| Account, invitations and profile | While the account exists. Section 7.3 applies after account deletion. |
| Membership and department affiliation | While the account exists; change history is retained as required for membership management |
| Role assignments and operation audits | Retained for the period required for security audit, dispute handling, or legal obligations; not automatically deleted with the account |
| Passkey credentials | Valid until revocation or account deletion. Revocation records follow audit needs. Expired challenges are cleared every 5 minutes. |
| TOTP credentials | Unconfirmed enrollments expire 10 minutes after creation and are cleared on schedule. Confirmed credentials stay until removal or account deletion. Removal invalidates all Portal sessions started with TOTP for that account and their linked authorized app sessions, but may not end local app sessions. |
| GitHub and QQ authorization and account links | Flows expire 5 minutes after initiation and are deleted on completion or during scheduled cleanup after expiry. Each link lasts until unlinking or account deletion. Unlinking invalidates Portal sessions created through that link and their authorized app sessions. It may not end local app sessions and does not revoke the grant with the provider. |
| GitHub and QQ link verification | Records the account, session, method, credential ID or email verification result, digest of the random browser token, and expiry separately for each provider. Verification lasts 5 minutes by default, at most 15 minutes, and ends on sign-out. Expired records are cleared every 5 minutes. |
| Authentication operations and records for reversing Passkey, GitHub and QQ linking operations | No automatic expiry. Operations staff remove records once no longer needed for audits or disputes. Not used to restore sessions. |
| Step-up proof | At most 2 minutes (capped by recent email verification lifetime where applicable), void once used, expired, or signed out; expired rows clear every 5 minutes |

### 5.2 Logs and backups

| Data | Period or method for determining retention |
| --- | --- |
| Access and network security logs | Operations must retain these for at least 6 months. Rotation and archiving depend on deployment settings. Section 2.1 lists exclusions. |
| Other operational logs | Operations must retain these for 30 days. Container logs rotate by size by default (10 MB per file, up to 10 files), not by age. |
| Backups | Operations staff must retain routine database backups for 30 days. Automated backups rotate by count only when a limit is set. Manual backups, failed-job backups and off-site archives do not rotate automatically. Staff keep them as needed for recovery or preservation and remove them when no longer needed. |

Rotation by size or count does not guarantee these periods. Operations staff must check retention separately, archive as needed and remove expired copies.

### 5.3 Activity and Showcase records

Activity content (including speaker names and agendas), organizer, registration, waitlist, check-in session, verification, attendance and revocation records stay as long as needed for activity management, security audits, disputes or legal obligations. Account deletion does not automatically erase them. Attendance and revocation records are append-only. Removing a checkpoint retains its sessions and attendance records but excludes them from statistics, personal activity records, progress and exports.

| Data | Period |
| --- | --- |
| Projection tokens and export records | Token lifetime and invalidation conditions are listed in Section 2.4; token digests and export records are retained as needed for security audit |
| Showcase submissions | Submissions stay in Trash for up to 30 days. Content administrators may permanently delete withdrawn projects, including those still in Trash. Until permanent deletion or expiry, the submitter can restore a submission in Trash to its prior nonpublic state or permanently delete it. On permanent deletion or expiry, the Portal clears the content of that submission and the versions it superseded and schedules unshared images for deletion. Other submissions are retained as needed for display, review, security audits, disputes or legal obligations. When a personal information deletion request is processed, submissions are deleted or anonymized and published content is withdrawn. |
| Showcase action and review records | Retained independently of submission content as needed for review, security audits, disputes or legal obligations |
| Temporary covers | Processing times out after 5 minutes by default. A processed image expires if not linked to a project or activity within 1 hour, including when the upload succeeds but saving fails. Timed-out, failed, abandoned or expired uploads are scheduled for deletion. |
| Linked covers | New covers on returned or cancelled submissions and uploaded covers on projects withdrawn by their submitters are kept for 30 days. Administrator withdrawal starts a 7-day period instead. Unexpired covers are kept until the submission expires in Trash or is permanently deleted, or for at least 30 more days after restoration. Expired covers become inaccessible, are scheduled for deletion and cannot be restored. When a project cover replacement is approved or an activity cover replacement or removal is saved, access to the old uploaded cover ends immediately and deletion is scheduled. |
| Cover upload records | File deletion does not delete the records in Section 2.10, including the uploading account, image ID, file digest, size and processing status. They have no automatic expiry. Operations staff must remove them once no longer needed for review, duplicate prevention, disputes or legal obligations. |

### 5.4 Unified identity records

| Data | Period |
| --- | --- |
| Authorization requests and logout confirmations | 5 minutes; removed after expiry |
| Authorization codes | 60 seconds, single use |
| ID Tokens and Access Tokens | 5 minutes; the database stores access-token digests, while ID Tokens are signed tokens |
| Application grants and revocation records | While the account exists; revocation records are retained as required for security audit |
| Authorized app sessions | Linked to the Portal session. Eligible for batch cleanup 24 hours after revocation, once related authorization code records are gone and no logout notifications are pending. |
| Logout delivery jobs | Eligible for batch cleanup 24 hours after delivery or 30 days after final failure. Cleanup of failed jobs is deferred while the identity service is paused or shutting down. |
| Unified identity audit | Retained for the period required for security audit, dispute handling, or legal obligations |

### 5.5 Expiry and deletion

Records past their periods are no longer used for authentication, authorization, activity check-in, or rate-limit decisions, and database cleanup follows operational schedules. Ending access to a cover and deleting the file are separate steps. Failed deletions are retried. Preservation for a dispute or legal obligation lasts only as long as required and does not restore visibility.

Backups rotate or are cleaned under Section 5.2; ending cover access or deleting profile data does not erase backup copies immediately. Recovery reconciles the database and private volume with current permissions, withdrawals, and confirmed deletion requests before access resumes.

After account deletion, Section 7.3 applies to any information in the records listed in Section 5 that can still identify a person.

## 6. Security

### 6.1 Transport and sessions

The Portal uses TLS. Section 2.6 lists the security settings for production session and unified identity confirmation cookies. The database stores only digests of session credentials and temporary random identifiers.

### 6.2 Credentials and logs

Verification codes use HMAC with a key version. Rate-limit subjects use HMAC digests generated with a separate key. The Passkey credentials and management information listed in Section 2.2 exclude private keys and biometric data. The Portal stores only SHA-256 digests of unified identity client credentials and encrypts signing private keys with a separate key. It stores dynamic QR tokens and projection tokens as digests and manual codes as HMACs.

Logs exclude request bodies and authentication credentials, and protocol endpoints do not log complete URLs, authorization codes, tokens, or cookies. Database and mail credentials are injected by the deployment environment and are not committed to the repository. Authentication writes use same-origin checks and temporary operation IDs so cancelled requests cannot take effect late.

### 6.3 Vulnerability reporting

No system can guarantee absolute security. Report security issues through the private channels in the [organization security policy](https://github.com/XAUFE-CA/.github/blob/main/SECURITY.md); do not disclose vulnerability details or personal information in a public issue.

## 7. Rights

### 7.1 Scope of rights

Under applicable law, you may access, copy, correct, supplement or delete your personal information and request its transfer to another network data processor you designate. You may also withdraw consent, restrict or object to processing, and file a complaint.

### 7.2 How to make a request

In the account center, you can correct your profile, view activity records and manage access under “Authorized apps”. Under “My submissions”, you can see submissions and review feedback, cancel submissions, withdraw projects or manage items in Trash, depending on their status.

Email the address in Section 10 to exercise any right in Section 7.1 or request account deletion. There is no self-service account deletion. XCA may ask for additional verification and will handle verified requests promptly under applicable law and communicate the outcome. Authorized staff handle account deletion and the related deletion or anonymization of information, so this is not immediate. The reply explains what was done, what was retained and why any part of a request could not be met.

**To request a transfer**, identify the information, your designated recipient and their contact details in your email. XCA will provide a way for that recipient to access and obtain the information if your identity can be verified, you consented to provide the information or it was collected under a contract, transfer is technically feasible and it does not harm others' lawful rights or interests.

To correct or remove a speaker name or withdraw consent to display it, email the address in Section 10 with the activity name and page URL, identifying the speaker or agenda item concerned.

To request removal or deletion of a cover, email the address in Section 10 with the project or activity name, page address and request. You do not need to send the original image. After verification, XCA stops displaying the cover or schedules deletion as appropriate. Older public static images require separate removal of the source file and clearing of caches. Withdrawing a project does not automatically delete those files. The Portal cannot recall copies that others have downloaded.

### 7.3 Deletion and backups

On account deletion, the Portal invalidates sign-in sessions, app grants and authorized app sessions, revokes or deletes Passkey and TOTP credentials, and removes or deletes GitHub and QQ account links. XCA must delete or anonymize email addresses, usernames, real names, academic details, bios, avatars and other personal information. Registration, attendance, review and audit records are not automatically erased. Using an account ID only as an internal link does not by itself make a record anonymous. This section also applies to records that can still identify a person.

If a retention period set by law or administrative regulation has not expired or deletion or anonymization is technically difficult, all processing other than storage and necessary security measures must stop. Backup copies are removed as their backups rotate or are cleaned. Manual archives have no fixed 30-day period. Confirmed deletion requests must be applied before restoring access under Section 5.5.

### 7.4 Withdrawal of consent

Withdrawing consent does not affect processing before the withdrawal. Withdrawing application authorization invalidates the relevant grant, authorized app sessions, and access tokens; it does not necessarily delete previously received information or terminate the application's local sessions. Other features that rely on consent may no longer be available.

### 7.5 Complaints

If you believe the processing of your personal information infringes your rights, you may complain to cyberspace administration, market regulation, and other authorities.

## 8. Minors

### 8.1 Children under 14

The Portal serves a university computing community and is not directed to children under 14. Before processing personal information of children under 14, XCA must establish and publish specific rules for that processing and obtain consent from a parent or other guardian. Guardians can request access or deletion by emailing the address in Section 10. If XCA learns it collected such information without guardian consent, it will delete it in accordance with law.

### 8.2 Users aged 14 to 18

Users aged 14 or older but under 18 should use the Portal with guardian guidance.

## 9. Changes

### 9.1 Revision dates

The “Last revised” date on this page identifies the version. Except for material changes under Section 9.2 or where separately announced, revisions apply from publication.

### 9.2 Material changes

Material changes include changes to processing purposes, information types, authentication methods, app authorization scopes, recipients or retention periods. XCA must give prominent advance notice of what will change and when. Material changes take effect on the date specified in that notice. Where renewed consent is required by law, XCA must obtain it separately. Neither dismissing the site preview notice nor continuing to use the Portal replaces consent.

## 10. Contact

### 10.1 Contact email

For personal information requests, account deletion, minor protection, and questions about this Policy, email [me@shenshijun.space](mailto:me@shenshijun.space).

### 10.2 Private communication

Provide necessary information through a private channel. Do not disclose email addresses, verification codes, invitation codes, session information, or identity documents in public issues, discussions, or comments.
