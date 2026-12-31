---
document: terms
locale: en
title: Terms of Service
description: Terms for accessing and using XCA Portal, including accounts, authentication, the account center, membership and permissions, activity participation, Showcase submissions, unified identity authorization, acceptable use, intellectual property, and liability.
updated: "2026-12-31"
status: effective
---

::ui-card{as="section" surface="auto" data-testid="legal-summary"}

## TL;DR · At a Glance

- **Service scope:** Public pages require no sign-in. Portal accounts are by invitation only. Accounts, membership and system permissions are separate. Only signed-in active members with access to an activity see speakers' full names.
- **Account security:** Protect invitation codes, verification codes, sessions, authenticators and Passkeys. Signing out does not clear ordinary terminal output or command history.
- **Activities and submissions:** Follow the activity page for registration and check-in. Do not act for others or share projection links without authorization. Active members may submit projects. Authors manage them in the account center. Cover uploads are off by default. Upload only images you have the right to use and display. Projects and their covers become public after approval. XCA may return or withdraw content that violates these Terms.
- **Acceptable use:** Use the Portal lawfully. Do not impersonate others, bypass security controls, abuse the service or infringe others' rights.
- **Application access:** Where unified identity is enabled, apps can reuse valid grants. Approved first-party apps without email access may also skip confirmation on first authorization. You can view and revoke grants in the account center.
- **Licenses and liability:** Source code and articles have separate licenses, and submitters retain rights in their submissions. Services may change for maintenance or security; statutory rights and liabilities are not excluded.
- **Leaving and appeals:** You can stop using the Portal and request account deletion or appeal by email.

This summary helps you understand the Terms. It does not replace the full text below or limit your rights under applicable law.
::

## 1. Acceptance

### 1.1 Scope of agreement

These Terms govern your access to and use of XCA Portal (the "Portal") and form an agreement between you and XCA.

### 1.2 Acceptance and stopping use

Read these Terms before using account features and related services. Where acceptance must be confirmed by law, XCA must provide appropriate notice and obtain that confirmation. If you disagree, you may stop using the relevant service; accessing public pages does not by itself constitute acceptance of terms that have not been reasonably brought to your attention.

### 1.3 Relationship with the Privacy Policy

The Privacy Policy applies to the processing of personal information. If these Terms and the Privacy Policy differ on the processing of personal information, the Privacy Policy prevails.

## 2. Service

### 2.1 Current service

The Portal provides public pages, a browser terminal, the Activity Center, the Showcase, session management and the account center. Invited accounts can sign in using an email OTP or, where enabled, an enrolled authenticator app (TOTP), a Passkey or a linked GitHub or QQ account. The Activity Center offers browsing, registration, waitlists, XCA Pulse check-in and projection. The Showcase displays approved projects and accepts submissions from active members.

The account center provides your profile, membership, activity records, “My submissions”, “Security” and “Authorized apps”. In Administration, content administrators use “Review projects” to review submissions and “Content audit” to view related actions. Where unified identity is enabled, the Portal offers OIDC authorization to apps reviewed and registered by XCA.

### 2.2 Unified identity service

The Portal provides sign-in information within the authorized scopes. `openid` provides a stable account identifier. `profile` uses the current username for both username and display name, never the invitation label or real name. `email` provides the email address.

If you are signed in to the Portal, do not need to reauthenticate and the app does not require fresh confirmation, any registered app can reuse a valid grant covering all requested scopes. Only a first-party app explicitly approved for preauthorization by XCA and registered without `email` may also skip confirmation if you have never authorized it. You must confirm broader access or the first new authorization after revocation. When prompted, you can review the requested scopes and allow or decline access. Skipping confirmation does not replace legally required consent.

The Portal does not provide roles, membership, departments, invitations, profile bios, avatars or authentication credentials to apps or issue refresh tokens. The app operator determines admission, business permissions and data retention. App authorization does not grant XCA membership or system permissions.

### 2.3 Features not provided

The Portal does not currently provide public registration, password sign-in, password recovery, paid features, comments, open public submissions or general file uploads. Only the covers described in Section 5.7 may be uploaded where enabled for a deployment. The Portal does not accept uploads of source files, profile avatars, speaker photos, or activity material files; activity resources are provided as HTTPS links.

GitHub and QQ sign-in work only with a linked Portal account. Neither can register an account, activate an invitation or grant membership or administrative permissions. The Portal does not accept third-party OIDC account sign-in.

### 2.4 Accounts and membership

An account does not grant XCA membership and does not automatically open restricted services or member-only content. Membership, department affiliation, and system permissions are confirmed and granted separately by XCA administrators; the administration workspace is available only to the relevant permissions.

### 2.5 Service availability

The service is provided as is and with its current conditions. XCA does not promise that the service will be uninterrupted, error-free, or permanently available, and does not promise a specific response time. Personal information retention and processing remain subject to the Privacy Policy and applicable law.

### 2.6 Activity Center

An activity's visibility, registration eligibility, capacity, waitlist and check-in arrangements follow the activity page and settings made by activity administrators or authorized organizers. Eligible accounts may register or join the waitlist. The waitlist advances in registration order as places become available. Cancellations, released places and staff adjustments follow the activity rules. Activities may be changed, postponed, cancelled or archived. XCA does not guarantee a place or successful check-in.

Portal account registration is by invitation only. In activity details, agendas and previews, only signed-in active XCA members with access to the activity see speakers' full names. Guests and accounts without active membership see surnames only, with asterisks for the rest. If the surname cannot be determined, only asterisks appear. The page rechecks visibility after membership changes.

Reasons for registration adjustments and manual check-ins are for authorized administration and audit only. They are not shown to participants. Staff must not include names or other personal information unrelated to the task.

XCA Pulse check-in uses dynamic QR codes or manual codes as specified by the checkpoint settings and on-site instructions. QR codes, manual codes, projection tokens and Activity Passes are for use only by the account holder or authorized staff within the activity. They must not be transferred, shared publicly or used to check in for someone else. The Portal stores check-in results, late flags, revocations and manual check-in records.

A device with a valid projection token can retrieve the activity title, categories, times, location, checkpoint, current rotating QR and manual codes, and aggregate counts without signing in, even for activities restricted to signed-in accounts or active members. Projection does not provide participant lists or individual attendance records. Open projection links only on authorized devices.

### 2.7 Showcase

The Showcase accepts submissions from active members. Content administrators review them. After approval, the project name, author handle, cover (if any), description, category, tags, preview and source links, release date, version, device requirements and changelog become public subject to the rules below. The public API also provides the original submission ID, the current version's submission time and, where applicable, the revision ID. XCA may return or withdraw a project and keeps the reason.

A handle that fails the format requirements in Section 5.5, including after name masking, appears publicly as “XCA member”. The Portal hides links where it detects member names or older credits outside the current format. Automatic matching covers only exact names or older credits of at least 2 characters and does not replace the submitter's own checks. Third parties operate preview, repository and other external sites. XCA does not guarantee their availability, security or content.

Submitters must ensure that the submission content and the works it links to are owned by them or authorized, and do not infringe others' intellectual property, privacy or other rights. XCA's review does not guarantee a submission's rights status or security.

## 3. Accounts and credentials

### 3.1 Invitations and accounts

An invitation is bound to the target email address and may be used only by the invitee. You must not transfer, sell, or share an invitation, account, or session.

### 3.2 Safekeeping credentials

Protect access to your bound email account, keep any GitHub or QQ account you link secure, safeguard invitation codes, verification codes, session credentials, authenticator secrets, recovery codes and Passkey authenticators, and do not disclose authentication credentials to others. If you discover unauthorized use of your account or lose your Passkey, contact XCA immediately under Section 11.

To remove an authenticator app, you need recent email verification and must confirm with a TOTP or recovery code. Removal invalidates all Portal sessions started with TOTP for your account and their linked authorized app sessions. It does not end Portal sessions started by other methods and may not end local app sessions.

Only link GitHub or QQ accounts you control. If you have not verified your identity recently, use an email code, an enrolled Passkey or an authenticator app code to link or unlink an account. Unlinking invalidates Portal sessions started through that link and their associated authorized app sessions. If you signed in through that link, the Portal issues a replacement session for the browser you just verified. Unlinking does not sign you out of GitHub or QQ or revoke your grant there. You can revoke the grant separately in the provider's app authorization settings.

### 3.3 Suspension and appeals

XCA may suspend an account, revoke sessions and application authorizations, or restrict access for security risks, unlawful use, violations of these Terms, or to comply with legal obligations, to the extent necessary and proportionate. Where permitted by law and security considerations, XCA must explain the reason; you may provide an explanation or appeal through the contact channel.

### 3.4 Profile corrections and deletion

After activating a membership invitation, enter your real name and academic details, then confirm or choose your username. The terminal, activity passes, list exports, and authorized apps use the username, not the internal invitation label. Do not use your real name as a username or take a username used by another account or reserved by an active invitation. You can change your username, real name, academic details, bio and avatar in the account center. Select your college, major, entry year and class to save profile changes. Changing only your sign-in email requires verification of both the current and new addresses, but does not require academic details.

Self-service account deletion is not currently available. You may request account deletion under Section 11.

### 3.5 Application authorization

The account center lists the applications authorized by the current account, their data scopes, authorization time, and related session counts, including first-party apps whose first sign-in was completed under preauthorization. You may revoke authorization at any time. Revocation invalidates the relevant grant, authorized app sessions, and access tokens; it does not necessarily delete previously received information or local accounts, or terminate local sessions. The application operator handles these under its own rules.

## 4. Acceptable use

### 4.1 General requirements

You must comply with applicable law and these Terms and must not engage in the following conduct.

### 4.2 Prohibited conduct

- access, scan, probe, penetrate, or bypass the security measures of the Portal, backend, database, a registered application, or another person's account without authorization;
- bypass or evade rate limits, authentication, origin checks, operation checks, application authorization, check-in verification, or other technical measures;
- impersonate others, forge application authorization, or make choices on the confirmation page on behalf of another person;
- register or check in on behalf of another person, or revoke records, without authorization (excluding authorized activity administrators or activity organizers acting under Section 5.4), or obtain, transfer, or publicly share check-in QR codes, manual codes, projection tokens, or Activity Passes without authorization;
- use the unified identity service to bypass the admission, permissions, or other security controls of a registered application;
- interfere with or disrupt the Portal, including denial-of-service attacks, malicious code, or unreasonable load from automated requests;
- scrape or collect other people's personal information in bulk, send spam, impersonate others, harass, or threaten others;
- publish unlawful, infringing, fraudulent, hateful, or harmful content;
- use the browser terminal to access the host, execute system commands, read host files, start subprocesses, or escape the virtual workspace;
- submit unlawful, infringing, false, or malicious content to the Showcase, or provide preview or source links to malicious or fraudulent sites;
- otherwise infringe the lawful rights of XCA, users, or third parties.

### 4.3 Security research

Security research must follow the [organization security policy](https://github.com/XAUFE-CA/.github/blob/main/SECURITY.md). Security testing without explicit authorization from XCA remains prohibited. Report vulnerabilities through private channels.

## 5. Information you submit

### 5.1 Authentication information

You submit email addresses, invitation codes, and verification codes through the authentication interface for identity verification. When changing your bound email, you must submit the verification codes sent to both the current and the new email address separately. You must not submit another person's personal information or sensitive information unrelated to authentication.

### 5.2 Profile

Your username, real name, bio and avatar must comply with applicable law and must not impersonate others, infringe the rights of others, or publish unlawful information. The bio is limited to 280 characters, and avatars are limited to site presets. Signing in does not grant access to other people's profiles, academic details, or administrative lists.

Before adding a speaker, editors must explain who can see the information under Section 2.6 and obtain the speaker's consent. Selecting a speaker from the directory fills in their real name or, if absent, their username, but not their department. In activity text shown to outsiders, the Portal automatically masks only exact matches of speaker or member profile names of at least 2 characters. Editors must manually check titles, descriptions, bios, agendas, recaps, images and links, including single-character names and spelling variants, and keep members' full names out of them. Obtain consent before adding other people's titles, bios or similar information. Members must not share speakers' full names outside XCA or publish them without consent.

### 5.3 Terminal input

The terminal is not a storage, messaging or file service. Do not enter verification codes, keys or other sensitive information in ordinary commands. Signing out or switching accounts leaves ordinary output and command history in the current tab. On shared devices, run `clear` to clear output and `xca history clear` to clear history, or close the tab.

### 5.4 Activity registration and check-in

You must register, join a waitlist and check in yourself. Self-service check-in uses a dynamic QR code or a 6-character manual code without Passkey or TOTP step-up verification. Historical records may retain earlier enhanced check-in method markers. Do not use another person's account to check in, submit false information or include verification codes, check-in codes, email addresses or other sensitive information in reasons for registration adjustments, manual check-ins or revocations.

Activity administrators and authorized organizers may set checkpoints, open check-in, generate projection links, register participants manually, record attendance and revoke check-ins within their permissions. Manual registration can cover multiple accounts and requires an audit reason but no step-up verification. The operator completes step-up verification for the selected accounts when recording attendance and for the specific attendance record when revoking it. Participants need not verify.

### 5.5 Showcase submissions

Only active members may submit, revise or resubmit their own work. Under “My submissions” in the account center, you can see your records and review feedback, cancel submissions, withdraw projects or manage items in Trash, depending on their status. If your membership ends, you can still sign in to manage earlier submissions under the conditions below.

The author handle defaults to your username. You may choose an alias instead. Handles for new submissions and revisions must be 1–40 characters long, starting with an ASCII letter or digit and containing only ASCII letters, digits, hyphens and underscores. Choose another handle if your username is too long. Check your handle, text, images, links and device requirements against the publication rules in Section 2.7. Do not include real names or other people's personal information. You must not submit content that infringes copyright, trademarks, patents, trade secrets or another person's privacy, or provide malware, phishing or fraudulent links.

Submitters retain rights in their submission content and authorize XCA to use it within the Portal for review, display, and necessary format adjustments. Submitters may cancel a pending submission or revision. Cancellation returns it to the submitter. Active members may edit a returned submission and submit it as a new project. For a returned revision, the preferred option is to edit and resubmit the version it was based on if that version is still editable.

Submitters may revise their own published projects. Only one revision per project may await review at a time. Unless withdrawn, the original remains public during review and if the revision is returned. Only an approved revision replaces it.

Even if their membership has expired, submitters may sign in and withdraw their own projects after a second confirmation. XCA may also withdraw projects. Withdrawal immediately ends public display and automatically returns any pending revision without deleting submission or review records. Only projects withdrawn by their submitters may be edited and resubmitted under the same project ID. Resubmission requires active membership and either a new cover or no cover. Public display resumes only after approval.

Submitters may move their own eligible returned submissions or projects they withdrew to Trash ("delete"), provided the version has not been replaced and has no pending revision. Submitters cannot move public projects, pending submissions or projects withdrawn by an administrator to Trash. Cancellation, moving to Trash and restoration require the submitter to sign in but do not require active membership.

Submissions stay in Trash for up to 30 days. Until permanent deletion or expiry, the submitter can restore a submission or permanently delete it by entering its exact name. Restoration returns the submission to its previous nonpublic state without sending it for review or publishing it. Resubmission requires choosing a cover again or submitting without one.

Content administrators may permanently delete a project withdrawn by either the submitter or an administrator, including a project still in Trash, provided it has not been replaced and has no pending revision. For each project, the administrator must give a reason, enter the exact project name and complete step-up verification.

On permanent deletion or expiry, the Portal clears the content of that submission and the versions it superseded, schedules unshared images for deletion, and keeps action, review and audit records. Permanent deletion cannot be undone.

### 5.6 GitHub feedback and contributions

When you submit issues, pull requests, or feedback through GitHub, the information is processed by GitHub and the rules of the relevant repository. Contributions are handled under the license published by that repository.

### 5.7 Project and activity covers

Project and activity cover uploads are controlled separately and are off by default. Covers remain optional where uploads are enabled. Active members may include a cover when submitting a project. People authorized to create or edit an activity may include a cover when doing so. Selecting and previewing a file does not upload it. Only the processed image is uploaded when you submit.

You must hold the necessary rights or have permission to use the image, including any legally required consent from identifiable people shown in it. Do not upload images containing unauthorized personal information, confidential material or credentials. Uploading does not transfer ownership. You authorize XCA to store, copy, crop, compress and convert the image only for validation, review, display within the limits below, and necessary backup and recovery.

- Project covers are reviewed with the submission and become public upon approval. A revision to a currently public project may keep the original cover or include a new one. A new cover replaces the original only upon approval. A returned revision leaves the original cover unchanged. Withdrawal ends public access to the project's uploaded cover.
- Activity covers follow the activity's current visibility settings and management permissions. People authorized to edit the activity may replace or remove the cover. Changes take effect only after a successful save.

A successful upload is not publication. If saving fails, the image is held temporarily without being linked to a project or activity. The uploader may discard it. Section 5 of the Privacy Policy covers temporary storage, retention after return or withdrawal, file deletion and backup rotation.

Rights holders may request withdrawal, deletion or action on infringement by emailing the address in Section 11 with the relevant project or activity and the reason. XCA handles verified requests under applicable law. Ending display cannot recall copies already downloaded by others.

## 6. Intellectual property

### 6.1 Source code and article licenses

The Portal source code is licensed under the MIT License; see `LICENSE` in the repository root. Portal articles are licensed under CC BY-NC-SA 4.0; see the license link in the footer. Neither license applies to Showcase submissions or uploaded covers. Rights remain with their respective holders, and XCA uses the content as authorized under Section 5.

### 6.2 Marks and third-party assets

XCA names, marks, banners, fonts, and other third-party assets are not licensed by the source-code or article license. Their use is governed by their own notices and licenses.

### 6.3 Quoting and adaptation

When quoting or adapting Portal articles, attribute XAUFE-CA (XAUFE Computer Association), note the changes, and comply with the non-commercial and share-alike conditions of CC BY-NC-SA 4.0. Reuse permitted by the MIT License must retain the copyright and license notice.

### 6.4 Restrictions on name use

You must not use XCA names or marks in a way that suggests XCA endorses your product or service.

## 7. Changes and termination

### 7.1 Changes and suspension

XCA may change, suspend, or terminate all or part of the service for maintenance, security, legal, or operational reasons, and may adjust activity arrangements, registration and check-in rules, return or withdraw Showcase submissions, add, suspend, or retire registered applications, and revoke the authorization of an application that violates these Terms.

### 7.2 Notice

XCA provides advance notice of material changes where feasible. For urgent security incidents, unlawful content, or third-party service interruptions, XCA may take necessary measures without advance notice.

### 7.3 Stopping use

You may stop using the Portal at any time; account deletion is handled under Section 3 and the Privacy Policy. After the service ends, personal information is handled under the Privacy Policy.

## 8. Disclaimer and limitation of liability

### 8.1 Service as is

The Portal is provided as is. To the extent permitted by law, XCA is not liable for indirect, incidental, special, or punitive damages, including lost profits, data, goodwill, or business opportunities.

### 8.2 Third-party services

Independent third-party sites, external links in activities and submissions, and registered applications are the responsibility of their operators, and XCA does not guarantee the availability, security, or content of external sites. XCA remains responsible for its applicable management, security and personal information protection obligations regarding third parties providing services such as mail and hosting to the Portal; using third-party services does not remove statutory obligations.

### 8.3 User responsibility and recovery

If you violate these Terms or infringe the rights of others, you bear the corresponding responsibility. XCA may seek compensation for losses caused by your breach.

### 8.4 Non-excludable liability

These Terms do not exclude or limit liability under applicable law for personal injury. They also do not exclude or limit liability for property damage caused intentionally or through gross negligence. Other liabilities and statutory rights that cannot lawfully be excluded or limited remain unaffected.

## 9. Governing law and disputes

### 9.1 Governing law

These Terms are governed by the laws of the People's Republic of China.

### 9.2 Friendly negotiation

The parties may seek to resolve disputes arising from these Terms or use of the Portal through friendly negotiation. If negotiation fails, either party may bring a claim before a competent people's court in accordance with law.

## 10. Changes to these Terms

### 10.1 Updates and date marking

XCA may update these Terms. The “Last revised” date on this page identifies the version. Except for material changes under Section 10.2 or where separately announced, revisions apply from publication.

### 10.2 Effectiveness and acceptance

XCA must give prominent advance notice of what will change and when, and obtain any confirmation required by law. Material changes take effect on the date specified in that notice. If you disagree, you may stop using the relevant service and exercise your legal rights. Neither dismissing the site preview notice nor continuing to use the Portal replaces legally required confirmation or consent to personal information processing.

## 11. Contact

### 11.1 Contact email

Notices under these Terms, account appeals, and deletion requests should be sent by email to [me@shenshijun.space](mailto:me@shenshijun.space).

### 11.2 Private communication

Use a private channel for requests involving accounts, personal information, or security. Do not disclose email addresses, verification codes, invitation codes, session information, or identity documents in public issues, discussions, or comments.
