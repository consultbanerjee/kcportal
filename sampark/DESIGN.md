# Sampark — design (v1 07.12.2026; v2 "like the old WhatsApp" 24.12.2026, release 79u)

Sampark is our own one-to-one chat, in the spirit of early WhatsApp: no broadcasts, no lists, no
shopping or business add-ons. One person talks to one person, can send files, and can chat with
the KC LEGAL assistant, which answers first questions and books paid consultations.

## 1. Where it runs

| Place | Address | Who can chat with whom |
|---|---|---|
| KC LEGAL website (widget) | kclegal.us, bubble at bottom right | Visitor ↔ KC LEGAL only (assistant first, office can take over) |
| Any other site of ours (widget) | e.g. rajasatyajitbanerjee.com | Visitor ↔ that site's inbox only, for that site's purpose |
| Portal (signed in) | (portal address)/sampark/app/ — shown inside the portal at Communication › Sampark chat (#/sampark), or in a new tab | Full Sampark: any Sampark user, files, firm inbox for office staff |
| Sampark on its own | sampark.kclegal.us/app/ (installable; Android app later) | Full Sampark after sign-up with phone number and password |
| Product page | portal.kclegal.us/sampark/ and sampark.kclegal.us | Features, open/install, "Chat with KC LEGAL" |

## 2. Parts

- **sampark service** (Node 22, Express, WebSocket, SQLite) in its own container `sampark`,
  on the same Docker network as the portal. Code: `sampark/` in the kcportal repository.
- **Web app** (`/app/`: `index.html`, `app.css`, `app.js`): chat list, chat screen, new chat, files, firm inbox. Installable (PWA). Runs only its own scripts (page security policy).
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
see each other automatically. A chat can be opened by account id only with such a colleague or with someone
already in a chat with you. Sign-up is phone number + password (one-time codes by SMS: later).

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
- Rate limits on sign-up, sign-in, messages, typing, read marks and uploads (per signed-in person; per address before sign-in).
  Widgets only work from approved websites (the browser must name the website).
- The sign-in token travels only in the request header. The live connection opens with a one-time key (`POST /api/ws-ticket`, 30 seconds).
- File and photo links are signed (`/api/files/id/expiry.signature`), valid about a day; a fresh link comes with every reading of the chat.
- Website visitors: files up to 25 MB, 100 MB a day, only papers, pictures and sound (first bytes checked).
- A firm inbox is tied to the portal's firm id on the first staff sign-on; a firm with a look-alike name cannot open it.

## 5a. Chat features (24.12.2026)

| Feature | How it is kept |
|---|---|
| Ticks: one (sent), two (delivered), blue (read) | `reads.delivered`, `reads.last` per person per chat; `rcpt` events on the live connection |
| Online / last seen | live connections; `users.last_seen`; `presence` events to people who share a chat |
| Reply with quote | a small copy of the quoted line in `msgs.meta.q` (works after the original is archived) |
| Forward (5 chats, 20 messages) | `POST /api/forward`; a file is not uploaded again |
| Edit (15 min), delete for everyone (1 hour), delete for me | `msgs.edited`, `msgs.deleted`, table `hidden`; a deleted file goes to the storage bin |
| Waiting messages | the app keeps unsent texts with a client id (`msgs.cid`); the server stores each id once |
| Mute, archive, pin (3) | table `prefs` (each person's own); a new message brings an archived chat back |
| Block | table `blocks`; a blocked sender's messages are kept for the sender only (`msgs.shadow`), one tick, no online / photo |
| Profile photo, about | table `avatars` (square JPEG under 48 KB), `users.about` |
| Photos, videos, voice notes, files | file in the cloud storage; a small preview (under 16 KB), caption, length in `msgs.meta` |
| Contact card, location | `msgs.type` contact / location with `meta` (the map opens from a plain link) |
| Search | chat list by name, number or last line (in the app); inside a chat `GET /api/convs/:id/search` (older months on request) |

Added 24.12.2026 (79v):

| Feature | How it is kept |
|---|---|
| Choose several messages | in the app; forward (`POST /api/forward`, 20) or delete for me (`POST /api/convs/:id/hide`, 100) |
| Clear chat (for me) | `prefs.cleared` = highest message id at that moment; everything up to it is hidden for that person, archives included |
| Starred | table `stars` with a short copy of the line; `GET /api/starred` |
| Mute 8 hours / 1 week / always | `prefs.muted` + `prefs.mute_until` |
| Files that wait | the app keeps a picked file (up to 100 MB) in the browser store (IndexedDB) until the server has all of it; `uploads.cid` lets the same upload go on where it stopped; a message is stored once per client id |
| Notifications when the app is closed | `push.js`: own key pair in `data/vapid.json`; table `push_subs` (10 devices a person); `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`; the notification is encrypted for the device (RFC 8291) and goes only to the notification services of the browser makers; none for a muted chat, a blocked sender, or a device that is connected; `public/app/sw.js` shows it |
| Website bubble | ticks, reply with quote, delete own message |

Running it: the service is in the repository's `docker-compose.yml` (service `sampark`); `deploy.sh` rebuilds it when files under `sampark/` change.

Nothing about a firm is written in the code: titles, assistant name, portal and app addresses come from `sites.json` (first entry = home firm) or the environment.

## 6. Rollout

1. v1 (now): service, web app, widget on kclegal.us and rajasatyajitbanerjee.com, portal tab and
   product page.
2. Next: Android app (wrapper of the web app with notifications) for the Play Store, free.
3. Done 24.12.2026 (79u): files in cloud storage, voice notes, ticks and the features in 5a, security fixes.
4. Done 24.12.2026 (79v): service in docker-compose and deploy.sh, notifications when the app is closed, the rows "Added 24.12.2026 (79v)" above. Sign-up stays phone number + password (owner: no SMS verification).
5. Later: encryption of the
   monthly archives, a storage per firm, white-label settings for other firms in Super Admin, the old website-chat
   inbox merged into this one.
