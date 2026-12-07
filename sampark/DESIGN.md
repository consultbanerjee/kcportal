# Sampark — design (v1, 07.12.2026)

Sampark is our own one-to-one chat, in the spirit of early WhatsApp: no broadcasts, no lists, no
shopping or business add-ons. One person talks to one person, can send files, and can chat with
the KC LEGAL assistant, which answers first questions and books paid consultations.

## 1. Where it runs

| Place | Address | Who can chat with whom |
|---|---|---|
| KC LEGAL website (widget) | kclegal.us, bubble at bottom right | Visitor ↔ KC LEGAL only (assistant first, office can take over) |
| Any other site of ours (widget) | e.g. rajasatyajitbanerjee.com | Visitor ↔ that site's inbox only, for that site's purpose |
| Portal (signed in) | portal.kclegal.us/sampark/app/ — opened from the "Sampark" tab, top right | Full Sampark: any Sampark user, files, firm inbox for office staff |
| Sampark on its own | sampark.kclegal.us/app/ (installable; Android app later) | Full Sampark after sign-up with phone number and password |
| Product page | portal.kclegal.us/sampark/ and sampark.kclegal.us | Features, open/install, "Chat with KC LEGAL" |

## 2. Parts

- **sampark service** (Node 22, Express, WebSocket, SQLite) in its own container `sampark`,
  on the same Docker network as the portal. Code: `sampark/` in the kcportal repository.
- **Web app** (`/app/`): chat list, chat screen, contacts, files, firm inbox. Installable (PWA).
- **Widget** (`/widget.js?site=KEY`): one script tag on any website; limited to that site's chat.
- **Product page** (`/`): what Sampark is, features, open/install, download.

## 3. Accounts

| Kind | How they sign in | Scope |
|---|---|---|
| portal | Already signed in to the portal; Sampark checks the portal session (`/api/me`) | Full; office roles also see their firm's inbox |
| app | Phone number + password on Sampark | Full |
| guest | Website visitor; a private browser token, name/phone asked by the assistant | Only their own site chat |
| inbox | One per firm/site (e.g. "KC LEGAL") | Shared by that firm's office staff |
| bot | "KC LEGAL Assistant" | Speaks in site chats while the assistant is on |

Contacts are found by exact phone number (no public directory). Office staff of the same firm
see each other automatically.

## 4. Assistant and booking

- Site chats start with the assistant. Each visitor message is passed to the portal's existing
  website chat (`/api/public/chat/...`), so the replies follow the instructions already set in the
  portal (voice, honesty rules, escalation, matrimonial knowledge, leads, tickets).
- When the assistant offers a consultation, Sampark shows a **Book consultation** button that opens
  the portal's paid booking page (`/#/book?firm=...`): slot, fee, payment, receipt.
- When office staff reply in the inbox, the assistant pauses for that chat ("Taken over by office");
  staff can hand it back to the assistant.
- Leads and tickets keep appearing in the portal exactly as now.

## 5. Data and limits

- Messages and accounts: SQLite file on the VPS (small, text only), backed up with the portal.
- Files: up to 15 MB each, kept 60 days on the VPS, then removed (a later step moves them to
  Google Drive, in line with the Drive rule).
- Passwords hashed (bcrypt); sessions are random tokens; every API checks who may see a chat.
- Rate limits on sign-up, sign-in, messages and uploads. Widgets only work from approved websites.

## 6. Rollout

1. v1 (now): service, web app, widget on kclegal.us and rajasatyajitbanerjee.com, portal tab and
   product page.
2. Next: Android app (wrapper of the web app with notifications) for the Play Store, free.
3. Later: files to Google Drive, voice notes, delivery/read ticks on the app, white-label settings
   for other firms in Super Admin.
