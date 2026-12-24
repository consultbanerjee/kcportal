# Bare Act library (75h): how the Acts factory publishes into the portal

The portal page is built. It shows "Coming soon" for every Act, rule, regulation, notification, circular and bye-law until the factory publishes it.
The tree (what will exist) is `lib/baretree.json`, built by `tools/build-baretree.js` from the 15-12-2026 master list. Ask the portal chat to add an Act or an instrument; item ids are `<act_id>.<kind><n>` (kinds: rules, regs, notif, circ, bye, order, amend, sched, table). `node_id` `act` is the Act itself.

## Publish one item
`POST /api/bare/feed` with header `x-relay-key` (the same key as the SARTHAC relay) and `X-Requested-With: kcportal`, JSON body:

```
{ "act_id": "limitation-1963", "node_id": "act", "status": "published",
  "verified_through": "2026-12-14",        // date the text was last checked against the official instruments
  "as_on": "2026-12-14", "edition": "optional label", "lang": "en",
  "expected_sections": 32,                 // must equal the number of sections sent
  "sections": [ { "num": "3", "heading": "Bar of limitation", "part": "Part II",
                  "text": "plain text, provisos and explanations inline",
                  "status": "in_force | not_yet_in_force | omitted | substituted", "in_force_from": "2024-07-01",
                  "notes": [ { "n": "1", "text": "Subs. by Act 10 of 2000, s. 2 (w.e.f. ...)", "status": "in_force" } ] } ] }
```
Rules: send only finished, verified text (publish rule POLICY_PUBLISH_v1). `num` is a string ("10A"); numbers must be unique. 6 MB limit per item. A failed check returns 400 and nothing changes; a good one replaces the item and keeps one earlier edition as `.prev`.
The page opens by itself when the first Act is published (Super Admin can force it open or closed on the Engines Board). Re-send each item at least every 45 days with a new `verified_through`, or readers see an amber "last checked" note.
Text lives on the VPS only for the items published; the compiled originals stay in Drive.

## Two grades of text (79y, 24-12-2026)
The feed takes an optional `"grade"`: `"verified"` (default, the publish rule above) or `"held"` (the text as it stands; readers see "Text as on <date>. Update check pending."). For held text `as_on` is the date printed in the text itself, or leave it out. A held text never replaces a verified text; a verified text replaces a held one. Only verified text gets the amber "last checked" note.
Bulk import of held text needs no factory: `BARE_RELAY_KEY=... node tools/bare-import.js --dir "<folder of .txt>"` sends each text to `PUT /api/actsplit/source/:short` with the header `x-act-id` (register id from `tools/bare-import-map.json`) and then calls `POST /api/actsplit/publish-batch`, which publishes every draft that passed all the splitter checks. `--dry` shows what would happen. Flagged drafts stay for review.
One Act can be switched off (Coming soon again, text kept) with `PUT /api/bare/act/:id/live {"on": false}` or the button on its page (Super Admin).
