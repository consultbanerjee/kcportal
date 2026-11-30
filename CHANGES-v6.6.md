# v6.6 (prepared 29 November 2026, NOT yet uploaded or deployed): Land Records, invoice recipients

## New (every firm)
- **Land Records** (left panel, Litigation group; module switch "Land Records" for the firm, and for advocates/staff in Team settings). Open Banglar Bhumi beside the portal, sign in and search there (your own login and captcha), paste the result or load the saved page, check the fields, save. Records are searchable by owner (spelling variants match: Banerjee / Bonerjee, Sk / Sheikh), plot, khatian, mouza and district. Saving the same plot again updates one record and keeps the earlier copy in its history. Download Word or PDF (headings and source line can be switched off), print, or file in the client's **Land Records** folder. Records are marked as copied from the website, not certified.
- **Invoices**: the send window now lets you choose, for e-mail and for WhatsApp separately, the details on the client page or "Someone else" and type any e-mail address (up to five, comma-separated) or any mobile number. Messages to someone other than the client begin "Dear Sir/Madam".

## Scheduled sending (e-mail and WhatsApp)
- **Scheduled Messages** page (Litigation group): schedule any message to a client or to anyone by choosing a date and time (India time). List shows Waiting / Sent / Ready / Not sent; Send now, Change, Cancel, Remove.
- **Invoices**: Send window has "When to send: Send now / Schedule for a date and time".
- A worker checks every 30 seconds; a message is claimed before sending so it never goes twice. WhatsApp goes out by itself only with the WhatsApp Business API; otherwise it becomes "Ready" with an Open WhatsApp button at the chosen time.
- **Home page**: search box under the heading (left-panel Search and Ctrl+K stay).

## Voice (hands free)
- Mic button at the bottom right of every staff page (or Alt+M). Languages: English, Hindi, Bengali. Click a box and speak to type it: say "comma", "full stop", "new line", "new paragraph"; e-mail and phone boxes understand "at the rate" and "dot"; "delete that" undoes the last typing.
- With no box active, speech is a command: "open clients", "go to accounts", "search for Sharma", "click save", "next field", "scroll down", "go back", "schedule a message", "add client", "read aloud", "help". Say "command ..." to give a command while a box is active. Delete, remove and sign out ask for a spoken "yes".
- "New task call Mr Das tomorrow at 10 am high priority" adds a task with the date. "Take a note" opens a note; "note check the order of 12 March" saves it.
- **Voice Notes** page: search, edit, Word and PDF download, make a task, add to a case diary. Notes are private to the writer. Table voice_notes, routes/voicenotes.js, private/views-voice.js, test/voice.js.
- Needs Chrome or Edge. The browser sends the audio to its own speech service (Google in Chrome), so for confidential matters type instead.

## Not done on purpose
- No captcha is read or bypassed, and Banglar Bhumi is never contacted by the portal. Staff do the search and captcha themselves.

## Technical
- New: landparse.js, routes/land.js, private/views-land.js, tables land_records and land_history, test/v66.js, routes/schedsend.js, private/views-sched.js, table scheduled_sends, test/sched.js. Changed: routes/invsend.js, routes/whatsapp.js (to_phone), private/views-billing.js, team.js / superadmin.js (module "land"), app.js (menu). Service worker cache kc-shell-v66. Route lock updated (525).

## Layout
- Left panel: Home, Clients, Accounts, Citations (Judgments, Research Desk), Drafting (AI Drafting, Letters), Folders, Email, CRM, Repository, Settings. Home dashboard: search box plus six boxes with shortcuts (and live counts for cases, tasks, leads, calls, messages, letter drafts) to every other screen. Clients and superadmin menus unchanged.

## Super Admin: Build Journal notes (added 30 November 2026)
- Three standing owner's notes are added once to the Build Journal: the domain is registered with Globehost (cancel hosting only); Titan Email is bought through Globehost (keep it active); DNS is managed at Cloudflare, not Globehost. The Domain and Titan lines of the running-cost register carry the same reminders.

## Online payments and bank details (added 30 November 2026)
- New: each firm can collect fees by card, UPI or net-banking through Razorpay, settled to the firm's own bank account. Settings → "Online payments (Razorpay) and bank account": Key ID, Key Secret, webhook secret, switch on/off. Nothing is built in for any one firm.
- Bank-transfer details (beneficiary, account, IFSC, bank, branch) are entered once in the same card and shown on the booking page, the standing pay page and the client's Fees page.
- A consultation booking is confirmed, and an invoice receipt posted, only when Razorpay's signed webhook says the payment was received (or when the office confirms it). A short payment does not confirm. A repeated webhook is not posted twice.
- Clients see "Pay ₹… online" on each unpaid invoice. The standing pay page takes any amount.
- UPI and QR payment stay as they were (free). Razorpay charges about 2% per online payment; UPI and bank transfer cost nothing.
- Setup in Razorpay: complete KYC, create live API keys, add the webhook URL shown in Settings with the event payment_link.paid and a secret of your choice.

## Free payments (30 November 2026, 23:34 IST)
- UTR claims (routes/utrclaims.js): after paying by UPI or bank transfer the payer gives the UTR, for a booking or an invoice. A UTR can be used once. It settles by itself when an imported bank statement carries a credit with that UTR for at least the amount; otherwise staff press "Money received" (Accounts → Invoices → Payments to confirm). Nothing is confirmed on the payer's word alone.
- Cashfree as an optional second gateway beside Razorpay (signed webhook, re-checked with Cashfree before posting). Settings → Online payments.
- Case law placeholder example now "KCL 1950 SC 1".
- Tests: test/utr.js (24 checks).
