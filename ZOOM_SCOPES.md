# Zoom scopes for the Freedom with AI CRM

Server-to-Server OAuth app on the FWAI Zoom account (account ID `kzb534ePRMWikWCu72h9jQ`).
Zoom Marketplace → the app → Scopes → Add scopes. Read-only scopes only.

## Already granted (checked 2 Dec 2026)

- `user:read:list_users:admin`, `user:read:user:admin`
- `meeting:read:list_meetings:admin`, `meeting:read:meeting:admin`, `meeting:read:past_meeting:admin`
- `meeting:read:list_past_instances:admin`, `meeting:read:list_past_participants:admin`, `meeting:read:list_registrants:admin`
- `report:read:meeting:admin`, `report:read:user:admin`
- `report:read:list_meeting_participants:admin`, `report:read:list_webinar_participants:admin`
- `webinar:read:webinar:admin`, `webinar:read:list_registrants:admin`

## Still to add

| Scope | Why |
|---|---|
| `webinar:read:list_webinars:admin` | **Needed now.** Lists the account's webinars. The Gold Hackathon (Sunday) and Inner Circle (Thursday) sessions are not regular meetings on this account, so they are most likely webinars; without this scope the CRM can't find them. |
| `webinar:read:list_past_instances:admin` | Every past session of a recurring webinar (one link used every Sunday / Thursday). |
| `report:read:webinar:admin` | Webinar summary report (start/end time of each session). Without it the end time is guessed from the last person to leave. |

## Not a scope: ask for the phone number at registration

Zoom gives no phone number unless the registration form asks for one. For the hackathon and
Inner Circle links: Registration → Edit → Questions → tick **Phone**, make it **Required**, Save.
The CRM then matches people to TagMango by phone too, not only by email.
