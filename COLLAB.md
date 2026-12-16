# How chats work together on the portal

Several Claude chats build this portal at the same time. These rules stop one chat from overwriting another's work.

## Master Index rule (added 17 Dec 2026, owner order)

The Google Sheet Vakpati_Master_Index (file id 1ONHWHWr2BmI0V72htU1sYy9NBRhjG7g8jHiGWbmdsSw, in Drive Vakpati/2_Judgments) is the master record of every judgment PDF fetched from courts.

1. FIRST PRIORITY: before any work on judgments, downloads, counts, folders or court data, read the Master Index (README, COURTS, UNITS, ISSUES) first.
2. 2. Every new download, rename, move or merge of judgment PDFs must be written back to the Master Index in the same job (UNITS counts, COURTS totals, JOBS_LOG row). A job is not finished until the index is updated.
   3. 3. The nightly sync updates the index automatically. If a job finds the index out of date, fix the index before anything else.
      4. 4. PDFs live only under Vakpati/2_Judgments/Vakpati_Judgments_Pdf/[court]/[year]/. Do not create other PDF locations.

## The rules

1. **GitHub is the master copy.** The repository `consultbanerjee/kcportal` holds the code. The server copy at `/opt/kcportal` only follows GitHub.
2. **Never edit portal files directly on the server.** Edit your copy, upload it to GitHub, then deploy. Data folders (`/data`, `.env`, backups) are not code and stay on the server.
3. **Before you start, look and claim.** Open the server terminal and run:
   ```
   cd /opt/kcportal && bash deploy.sh --status
   bash deploy.sh --claim "<your chat name>: <files you will change>"
   ```
   `--status` shows the last deploys, which chat is working on which files, edits made on the server that are not on GitHub, and commits waiting to go live. If another chat has claimed a file you need, wait or work around it.
4. **Before uploading a file to GitHub, check that GitHub's copy is still the one you started from.** Compare GitHub's copy with your starting copy (for example by a SHA-256 of the raw file). If it changed, merge the other chat's changes into yours first. Upload only the files you changed, never whole folders.
5. **Go live only with the deploy script:**
   ```
   cd /opt/kcportal && bash deploy.sh "<your chat name>: <what changed>"
   ```
   The script:
   - lets one chat deploy at a time;
   - stops if GitHub's new commits touch a file another chat has edited on the server and not uploaded;
   - keeps other chats' server-only edits in place;
   - settles clashes that are only version numbers in `public/index.html` and `public/sw.js` (GitHub's copy wins);
   - builds, runs the must-still-work check, writes a line to `/var/log/kcportal-deploy.log` and releases your claim.
6. **Version numbers.** When you change `public/*.js` or `style.css`, raise the version in `public/index.html` (`?v=`) and the cache name in `public/sw.js` above the highest version already on GitHub.
7. **Route lock.** New routes or screens go into `test/routes.lock.json` as additions only.
8. **Record your work.** Write it with date and time in the Build Journal (Super Admin) and in the Google Keep note "KC LEGAL LOG BOOK 2", newest entry on top.
9. **White-label.** Every change applies to all firms unless the owner says it is for one firm.

## If you find edits on the server that are not on GitHub

Do not delete them, overwrite them or reset the server to GitHub. They are another chat's work in progress. Deploy with the script, which keeps them. If they block you, say so in the Keep log book and in your reply to the owner.
