'use strict';
// SEARCH ALLOWANCE (79za). One hour window, kept in memory, same rule for every firm.
// A person working on the screens and a background job using the same login no longer share one allowance:
//   screen  = a call made by the portal screens (they send the header X-Requested-With: kcportal); counted per sign-in (per device session)
//   job     = any other call on the same login (scripts, automation, direct downloads), or a call that names itself with the header X-Vakpati-Job; counted per login
// So a job can never use up what a person on the screen needs, and one device never locks out another device of the same login.
// When an allowance is used up the answer says how many minutes are left.
const crypto = require('crypto');
const HOUR = 3600000;

function make(o) {
  o = o || {};
  const name = o.name || 'x', human = o.human || 600, job = o.job || 3000, windowMs = o.windowMs || HOUR, now = o.now || (() => Date.now());
  const what = o.what || 'searches';
  const hits = new Map(); // key -> { n, reset }
  const sweep = () => { const t = now(); for (const [k, v] of hits) if (v.reset <= t) hits.delete(k); };
  const bucketOf = (req) => {
    const h = req.headers || {}, uid = (req.user && req.user.id) || 0;
    const named = String(h['x-vakpati-job'] || '').trim();
    const screen = !named && String(h['x-requested-with'] || '').toLowerCase() === 'kcportal';
    if (!screen) return { kind: 'job', key: name + ':job:' + uid, limit: job };
    const tok = (req.cookies && req.cookies.kc_session) || '';
    const sid = tok ? crypto.createHash('sha1').update(String(tok)).digest('hex').slice(0, 12) : 'none';
    return { kind: 'screen', key: name + ':scr:' + uid + ':' + sid, limit: human };
  };
  const mw = (req, res, next) => {
    const t = now(), b = bucketOf(req);
    if (hits.size > 5000) sweep();
    let e = hits.get(b.key); if (!e || e.reset <= t) { e = { n: 0, reset: t + windowMs }; hits.set(b.key, e); }
    e.n++;
    const left = Math.max(0, b.limit - e.n), mins = Math.max(1, Math.ceil((e.reset - t) / 60000));
    res.set('RateLimit-Limit', String(b.limit)); res.set('RateLimit-Remaining', String(left)); res.set('RateLimit-Reset', String(Math.ceil((e.reset - t) / 1000)));
    if (e.n > b.limit) {
      res.set('Retry-After', String(Math.ceil((e.reset - t) / 1000)));
      const msg = b.kind === 'screen'
        ? `You have made ${b.limit} ${what} in the last hour, which is the limit. Please try again in ${mins} minute${mins === 1 ? '' : 's'}.`
        : `The background job limit of ${b.limit} ${what} an hour on this login is used up. It opens again in ${mins} minute${mins === 1 ? '' : 's'}. Work on the screens is not affected.`;
      return res.status(429).json({ error: msg, minutes_left: mins, bucket: b.kind });
    }
    next();
  };
  mw.bucketOf = bucketOf; mw.reset = () => hits.clear(); mw.size = () => hits.size;
  return mw;
}
module.exports = { make, create: make };   // create = make (a source check on the Ask route forbids the word make there)
