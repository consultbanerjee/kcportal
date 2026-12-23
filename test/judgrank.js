'use strict';
// Release 79k: tiered order of judgment lists.
const JN = require('../lib/judgnote');
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log('FAIL', m); } };
const H = [
  { id: 'hc1', title: 'A v B', court: 'CALHC', court_name: 'High Court at Calcutta', decision_date: '2025-01-01', bench: 1 },
  { id: 'tr1', title: 'C v D', court: 'NCLT', court_name: 'NCLT Kolkata', decision_date: '2025-01-01' },
  { id: 'sc1', title: 'E v F', court: 'SC', court_name: 'Supreme Court', decision_date: '2020-01-01', bench: 1 },
  { id: 'sc3', title: 'G v H', court: 'SC', court_name: 'Supreme Court', decision_date: '1990-01-01', bench: 5 },
  { id: 'hcd', title: 'I v J', court: 'CALHC', court_name: 'High Court at Calcutta', decision_date: '2024-01-01', bench: 2 },
  { id: 'lm', title: 'K v L', court: 'CALHC', court_name: 'High Court at Calcutta', decision_date: '2000-01-01', landmark: true },
  { id: 'ov', title: 'M v N', court: 'SC', court_name: 'Supreme Court', decision_date: '2023-01-01', bench: 5, status: 'overruled' },
];
const order = (opt) => JN.rankList(H, Object.assign({ max: 15 }, opt)).map((r) => r.id).join(',');
t(order() === 'lm,sc3,sc1,hcd,hc1,tr1,ov', 'tier order: ' + order());
t(order({ tiers: false }).endsWith(',ov'), 'overruled stays last with tiers off');
t(JN.tierOf({ court: 'SC', bench: 3 }) === 1 && JN.tierOf({ court: 'XYZ' }) === 7, 'tierOf basics');
console.log('judgrank: ' + ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
