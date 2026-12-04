# v6.7 (4 December 2026): Email redesigned as a Titan-style mailbox

## New (every firm with a mailbox set up under Super Admin → firm → Mailbox)
- **Email** is now a full mailbox in three panes, like Titan: folders left, mail list middle, reading pane right.
- **Folders**: Inbox (unread count, also shown on the Email menu item), Starred, Sent, Drafts, Scheduled, Archive, Spam, Trash; the firm's own folders (create, inside another folder, rename, delete — its mails go to Trash); drag mails onto a folder to move them.
- **Labels**: create with a colour, edit, delete; apply to one or many mails; click a label to see its mails from every folder.
- **List**: preview line, attachment clip, star, unread dot, replied arrow, "needs person" / "urgent" AI notes; select boxes (and Shift/Ctrl-click) with bulk Archive, Delete, Mark read / unread, Star, Move, Label, Spam / Not spam; filter All / Unread / Starred / Has attachment; search by sender, recipient, subject or text; pages of 25 / 50 / 100; Empty Trash / Empty Spam.
- **Reading pane**: Archive, Delete, Star, Mark unread, Block, Label, Spam / Not spam; under the dots: Reply, Reply all, Forward, Move to folder, Print, Show original, Download (.eml), Unsubscribe (when the sender offers it), Unblock. Sender, To / Cc and full details; attachments with preview and download; pictures from the internet can be held back ("Show pictures").
- **Writing**: To / Cc / Bcc with suggestions from clients and addresses used before; bold, italic, underline, strike, size, colour, bullets, numbering, alignment, indent, links, clear formatting; attachments by button or drag and drop (25 MB in all); signature; insert a template; Write with AI (when the AI e-mail service is on); draft saved every 30 seconds and on close; minimise / full screen; warning when the text mentions an attachment but none is attached.
- **Send** with Undo (0–30 seconds, set in Mail settings) and **Schedule send**: tomorrow 9 am, tomorrow 1 pm, Monday 9 am, or any date and time. Scheduled mails show under Scheduled with Send now and Cancel (cancel puts it back in Drafts). Replies are threaded and the original is marked as replied; a copy of every sent mail is saved in Sent.
- **Forward** carries the original attachments (each can be removed).
- **Blocked senders**: Block from a mail or add an address; their mail goes to Spam. Unblock any time.
- **Templates**: ready-made mails for the whole firm; start a new mail from one or insert into any mail.
- **Mail settings** (each person): reading pane on the right or off, comfortable / compact list, pictures from the internet, preview line, mails per page, undo seconds, signature.
- **Keyboard**: c new, r reply, a reply all, f forward, e archive, # delete, s star, u unread, j / k next / previous, / search, Esc back.
- **Phone**: one pane at a time, folders open from the ☰ button.
- **AI e-mail assistant** stays: "AI assistant" in the mail folders opens the old screen (now at #/mailai); AI notes and a ready AI draft reply show on the mail itself, with "Use the AI draft reply" and "Reply with AI".

## Not possible through a mailbox connection (done in Titan's own admin if needed)
- Auto-reply (out of office), mail forwarding rules and server filters, read receipts. These are settings of the Titan account itself.

## How it works
- Mail is read live from the firm's mail server over IMAP (one connection per firm, kept for two minutes) and sent over SMTP. Nothing from the mailbox is stored on the portal server; the portal keeps only labels, blocked senders, templates, recent addresses, each person's mail settings and the scheduled-send queue (cleared once sent).
- Mail HTML is shown in a sandboxed frame: scripts, forms and frames are removed and cannot run.
- Access: firm Admin always; advocates and staff when the firm allows them the e-mail service. Sending needs the service "E-mail sending" (Super Admin).

## Technical
- New: routes/webmail.js (API /api/wm/*, tables wm_labels, wm_msg_labels, wm_blocked, wm_templates, wm_addr, wm_outbox), private/views-mail.js, test/webmail.js (61 checks against a real IMAP and SMTP server).
- Changed: routes/aimail.js (exports triage), routes/control.js (features.webmail), server.js (route + worker; the AI mail worker was started twice, now once), private/views-ai.js (old list moved to #/mailai), private/manifest.json, public/app.js (menu), public/style.css, public/sw.js (cache kc-shell-v67a), routes/journal.js (v6.7.0), test/routes.lock.json (587).
