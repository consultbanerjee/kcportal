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

## 5. Data and limits (updated 08.12.2026)

- **Everything lives in Google Drive** (KC LEGAL Drive, folder `Vakpati_Sampark_Chat`): files in `Files/YYYY-MM`, old chats in
  `Chats/YYYY-MM`. The server keeps only accounts, the last 30 days of messages and a small index.
- **Files up to 1 GB** (3 GB per person per day). The browser sends a file in 8 MB pieces; an interrupted upload resumes
  where it stopped. When complete it goes to Drive in 32 MB pieces and the server copy is deleted at once. Downloads stream
  from Drive through Sampark (with resume/seek); only members of that chat get the link.
- **Chats older than 30 days** are compressed (gzip) per chat per month into Drive and deleted from the server (checked daily).
  Scrolling up in a chat brings them back from Drive automatically.
- Drive access comes through a small internal bridge in the portal (`/api/sampark-bridge/drive`): it hands Sampark a
  short-lived key; Google secrets stay in the portal. The bridge works only from inside the server with a shared key.
- If Drive is unreachable, a finished upload waits on the server and is retried automatically (up to 20 times); uploads are
  refused when the disk has less than the file size + 3 GB free.
- Passwords hashed (bcrypt); sessions are random tokens; every API checks who may see a chat.
- Rate limits on sign-up, sign-in, messages and uploads. Widgets only work from approved websites.

## 6. Rollout

1. v1 (now): service, web app, widget on kclegal.us and rajasatyajitbanerjee.com, portal tab and
   product page.
2. Next: Android app (wrapper of the web app with notifications) for the Play Store, free.
3. Later: files to Google Drive, voice notes, delivery/read ticks on the app, white-label settings
   for other firms in Super Admin.
