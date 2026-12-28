---
document: terms
locale: en
title: Terms of Service
description: Terms for accessing and using XCA Portal, including accounts, authentication, the account center, membership and permissions, activity participation, Showcase submissions, unified identity authorization, acceptable use, intellectual property, and liability.
updated: "2026-12-28"
status: effective
---

::ui-card{as="section" surface="auto" data-testid="legal-summary"}

## TL;DR · At a Glance

- **Service scope:** Public pages require no sign-in. Registration is by invitation only. Only signed-in active XCA members see speakers' full names. Other visitors see surnames only. Accounts, membership and system permissions are separate. The Activity Center provides registration, waitlists and check-in; the Showcase accepts submissions from active members.
- **Account security:** Safeguard invitation codes, verification codes, sessions and Passkey authenticators. Contact XCA if you notice unauthorized activity.
- **Activities and submissions:** Registration and check-in follow the activity page, and check-in credentials are for your own use only. Project and activity cover uploads are separate options, both off by default. Upload only images you have the right to use and display. Projects and their covers become public only after content administrator approval, and XCA may return or withdraw content that violates these Terms.
- **Acceptable use:** Use the Portal lawfully. Do not impersonate others, bypass security controls, abuse the service, check in for others or infringe others' rights.
- **Application access:** Where unified identity is enabled, you can review requested data scopes, allow or decline access, and revoke existing access at any time; approved first-party apps (without email access) follow the preauthorization rules, and registered apps operate independently.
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

The Portal provides public pages, a browser terminal, the Activity Center, the Showcase, email OTP sign-in and, where enabled, TOTP and Passkey sign-in for invited accounts, session management, and the account center. The Activity Center provides activity browsing, registration and waitlists, XCA Pulse check-in, projection display, and personal activity records; the Showcase displays projects approved by content administrators and accepts submissions from active members. The account center provides profile, membership, personal activity records, account security, and application authorization management; accounts with the relevant permissions may use the administration workspace. Where unified identity is enabled for a deployment, the Portal acts as a unified identity provider, offering OIDC authorization services to registered applications that XCA has reviewed.

### 2.2 Unified identity service

The Portal provides the information required for sign-in to a registered application after the account authorizes it. The `openid` scope provides a stable account identifier; `profile` uses the current username for both username and display name, never the invitation label or real name; `email` provides the email address. Approved first-party apps do not register the `email` scope; the first time an account signs in to such an app—with no prior authorization record—the Portal completes authorization directly without showing the confirmation page. Existing consent is reused when it covers the requested scopes; additional scopes or a prior revocation still require confirmation. The Portal does not provide roles, membership, departments, invitations, profile bio, avatars, or authentication credentials to applications, and does not issue refresh tokens. Application admission, business permissions, and data retention are determined by the application operator; an application authorization does not grant XCA membership or system permissions.

### 2.3 Features not provided

The Portal does not currently provide public registration, password sign-in, password recovery, paid features, comments, open public submissions or general file uploads. Only the covers described in Section 5.7 may be uploaded where enabled for a deployment. The Portal does not accept uploads of source files, profile avatars or speaker photos.

Authentication is passwordless: currently a one-time code sent to the bound email address, with authenticator apps (TOTP) and Passkeys supported where enabled. The Portal does not accept third-party OIDC account sign-in, and signing in to a registered application through unified identity does not constitute Portal membership or administrative permission. When other authentication or service methods are enabled, the Portal will explain them separately.

### 2.4 Accounts and membership

An account does not grant XCA membership and does not automatically open restricted services or member-only content. Membership, department affiliation, and system permissions are confirmed and granted separately by XCA administrators; the administration workspace is available only to the relevant permissions.

### 2.5 Service availability

The service is provided as is and with its current conditions. XCA does not promise that the service will be uninterrupted, error-free, or permanently available, and does not promise a specific response time. Personal information retention and processing remain subject to the Privacy Policy and applicable law.

### 2.6 Activity Center

An activity's visibility, registration eligibility, capacity, waitlist and check-in arrangements follow the activity page and the settings made by activity administrators. Eligible accounts may register or join the waitlist; the waitlist advances in registration order as places become available, and cancellations, released places and administrator adjustments follow the activity rules. Activities may be changed, postponed, cancelled, or archived, and XCA does not guarantee that a registrant will obtain a place or complete check-in.

Registration is by invitation only. In activity details, agendas, and previews, only signed-in active XCA members with access to the activity see speakers' full names. Guests and accounts without active membership see surnames only, with asterisks for the rest. If the surname cannot be determined, only asterisks appear. The page rechecks visibility after membership changes.

Reasons for registration adjustments and manual check-ins are for authorized administration and audit only. They are not shown to participants. Staff must not include names or other personal information unrelated to the task.

XCA Pulse check-in uses dynamic QR codes or manual codes, and the available methods follow the checkpoint settings and on-site instructions. QR codes, manual codes, projection tokens and Activity Passes may be used only by the account holder or authorized administrators within the activity, and must not be transferred, publicly shared or used for check-in on another person's behalf. Check-in results, late flags, revocations and manual check-in records are stored by the Portal; the projection screen displays only public activity details, the current rotating QR code and manual code, and aggregate counts.

### 2.7 Showcase

The Showcase accepts submissions from active members. After a content administrator approves a project, its author handle, cover (if any), description, tags, preview and source links, version, and changelog become public. XCA may return or withdraw a project and keeps the reason. Older credits outside the format in Section 5.5 appear publicly as “XCA member”. Preview, repository and other links point to third-party sites operated by others, and XCA does not guarantee their availability, security or content.

Submitters must ensure that the submission content and the works it links to are owned by them or authorized, and do not infringe others' intellectual property, privacy or other rights. XCA's review does not guarantee a submission's rights status or security.

## 3. Accounts and credentials

### 3.1 Invitations and accounts

An invitation is bound to the target email address and may be used only by the invitee. You must not transfer, sell, or share an invitation, account, or session.

### 3.2 Safekeeping credentials

Protect access to your bound email account, safeguard invitation codes, verification codes, session credentials, authenticator secrets, recovery codes and Passkey authenticators, and do not disclose authentication credentials to others. If you discover unauthorized use of your account or lose your Passkey, contact XCA immediately under Section 11.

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
- register or check in on behalf of another person, or obtain, transfer, or publicly share check-in QR codes, manual codes, projection tokens, or Activity Passes without authorization;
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

Before adding a speaker, editors must explain who can see the information under Section 2.6 and obtain the speaker's consent. Selecting a speaker from the member directory fills in their real name or, if absent, their username, but not their department. The Portal masks exact matches of speaker names and names on member profiles in activity text shown to outsiders. Editors must still review titles, descriptions, bios, agendas, recaps, images, and links and keep members' full names out of them. Obtain consent before adding other people's titles, bios, or similar information. Members must not share speakers' full names outside XCA or publish them without consent.

### 5.3 Terminal input

Terminal input is used for the current session. The Portal does not provide the terminal as a storage, messaging, or file service, and you should not enter content that must be retained in the terminal.

### 5.4 Activity registration and check-in

Registration, waitlists, check-in, and manual check-in should be performed by the account holder or recorded by an authorized administrator. You must not have another person check in on your behalf, submit false information, or enter verification codes, check-in codes, email addresses, or other sensitive information in reasons for registration adjustments, manual check-ins, or revocations. Activity administrators set check-in checkpoints, and the available manual codes and enhanced verification requirements follow the activity page and on-site instructions.

### 5.5 Showcase submissions

Only active members may submit their own work. The author handle defaults to your username. You may choose an alias instead. New submissions and revisions require 1–40 characters, starting with an ASCII letter or digit and containing only ASCII letters, digits, hyphens, and underscores. Choose another handle if your username is too long. Handles, text, images, links, and device requirements become public. Do not include real names or other people's personal information. You must not submit content that infringes copyright, trademark, patent, trade secrets, or another person's privacy, or provide malware, phishing, or fraudulent links.

Submitters retain rights in their submission content and authorize XCA to use it within the Portal for review, display, and necessary format adjustments. Submitters may cancel a pending submission or revision. Cancellation returns it to the submitter. Active members may edit a returned submission and submit it as a new project. For a returned revision, the preferred option is to edit and resubmit the version it was based on if that version is still editable.

Submitters may revise their own published projects. Only one revision per project may await review at a time. Unless withdrawn, the original remains public during review and if the revision is returned. Only an approved revision replaces it.

Even if their membership has expired, submitters may sign in and withdraw their own projects after a second confirmation. XCA may also withdraw projects. Withdrawal immediately ends public display and automatically returns any pending revision without deleting submission or review records. Only projects withdrawn by their submitters may be edited and resubmitted under the same project ID. Resubmission requires active membership and either a new cover or no cover. Public display resumes only after approval.

Submitters may delete their own returned submissions or projects they withdrew, provided the version has not been replaced and has no pending revision. Submitters cannot directly delete public projects, pending submissions or projects withdrawn by an administrator. Cancellation, deletion and restoration require the submitter to sign in but do not require active membership.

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

When quoting or adapting Portal articles, attribute XAUFE-CA (XCA Computer Association), note the changes, and comply with the non-commercial and share-alike conditions of CC BY-NC-SA 4.0. Reuse permitted by the MIT License must retain the copyright and license notice.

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

This section does not exclude or limit liability for personal injury or property damage caused intentionally or by gross negligence where required by law, or any other liability or user rights that cannot lawfully be excluded or limited.

## 9. Governing law and disputes

### 9.1 Governing law

These Terms are governed by the laws of the People's Republic of China.

### 9.2 Friendly negotiation

The parties may seek to resolve disputes arising from these Terms or use of the Portal through friendly negotiation. If negotiation fails, either party may bring a claim before a competent people's court in accordance with law.

## 10. Changes to these Terms

### 10.1 Updates and date marking

XCA may update these Terms. The updated Terms display the last revision date on the page.

### 10.2 Effectiveness and acceptance

Before a material change takes effect, XCA must provide prominent notice and obtain any confirmation required by law. If you disagree, you may stop using the relevant service and exercise your legal rights; continued use does not replace legally required confirmation or consent to personal information processing.

## 11. Contact

### 11.1 Contact email

Notices under these Terms, account appeals, and deletion requests should be sent by email to [me@shenshijun.space](mailto:me@shenshijun.space).

### 11.2 Private communication

Use a private channel for requests involving accounts, personal information, or security. Do not disclose email addresses, verification codes, invitation codes, session information, or identity documents in public issues, discussions, or comments.
