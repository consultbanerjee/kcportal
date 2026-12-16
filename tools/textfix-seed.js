'use strict';
// Seeds textfix_queue from lines "U|<court_id>|<doc_id>" (engine parascan output) on stdin. Run in the portal container:
//   docker exec -i kcportal-portal-1 node tools/textfix-seed.js < /opt/vakpati/ops/parascan.out
// court_id 1 = SC, 2 = CALHC. SC goes first (priority 5), Calcutta after (priority 1). Re-running adds only new ones.
const { db } = require('../lib'); require('../routes/textfix');
const C = { 1: ['SC', 5], 2: ['CALHC', 1] };
const ins = db.prepare('INSERT OR IGNORE INTO textfix_queue(court,doc_id,priority) VALUES(?,?,?)');
let buf = ''; let n = 0;
process.stdin.on('data', (d) => { buf += d; });
process.stdin.on('end', () => { db.exec('BEGIN'); for (const l of buf.split('\n')) { const p = l.trim().split('|'); if (p[0] === 'U' && C[p[1]] && /^\d+$/.test(p[2])) { n += ins.run(C[p[1]][0], p[2], C[p[1]][1]).changes; } } db.exec('COMMIT'); console.log('queued ' + n); });
