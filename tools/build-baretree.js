'use strict';
// Builds lib/baretree.json: the Bare Act tree (Act -> rules, regulations, notifications, circulars, bye-laws, amending Acts, schedules, tables).
// Source: the Acts master list of 15.12.2026 (Drive _Factory/ACT_MASTER_v3.json). Every title here is a LEAD for the factory to confirm;
// nothing is shown as text until the factory publishes it (state stays "soon"). Run: node tools/build-baretree.js
const fs = require('fs'), path = require('path');
const K = { R: 'rules', G: 'regs', N: 'notif', C: 'circ', B: 'bye', A: 'amend', S: 'sched', T: 'table', O: 'order' };
// id | name | jur | tag | wave ; then lines: "R title" children; "> name|id|wef" replaces; "< name|id|wef" replaced by; "- name" repeals
const SRC = `
@constitution-india|Constitution of India|C|in_force|1
A Constitution Amendment Acts (1st to 107th)
O Constitution (Application to Jammu and Kashmir) Order, 2019
O Constitution (Scheduled Castes) Order, 1950
O Constitution (Scheduled Tribes) Order, 1950
N Commencement notifications of recent Amendment Acts
@limitation-1963|Limitation Act, 1963|C|in_force|1
> Indian Limitation Act, 1908
N Commencement notification
A West Bengal amendment
O Supreme Court limitation extension orders (2020 to 2022)
@cpc-1908|Code of Civil Procedure, 1908|C|in_force|2
> Code of Civil Procedure, 1882
S First Schedule: Orders I to LI
A Calcutta High Court amendments to the First Schedule
A Commercial Courts Act, 2015 amendments to the Code
R Calcutta High Court Original Side Rules
R Calcutta High Court Appellate Side Rules
@bnss-2023|Bharatiya Nagarik Suraksha Sanhita, 2023|C|in_force|1
> Code of Criminal Procedure, 1973|crpc-1973|2024-07-01
N Commencement notifications
R Central rules under the Sanhita
R West Bengal rules under the Sanhita
T Correspondence table: BNSS and CrPC
@bns-2023|Bharatiya Nyaya Sanhita, 2023|C|in_force|1
> Indian Penal Code, 1860|ipc-1860|2024-07-01
N Commencement notifications
T Correspondence table: BNS and IPC
@bsa-2023|Bharatiya Sakshya Adhiniyam, 2023|C|in_force|1
> Indian Evidence Act, 1872|iea-1872|2024-07-01
N Commencement notifications
T Correspondence table: BSA and Evidence Act
@contract-1872|Indian Contract Act, 1872|C|in_force|2
@ni-1881|Negotiable Instruments Act, 1881|C|in_force|2
N Notifications under sections 138, 143A and 148
A Amendment Acts 1988, 2002, 2015 and 2018
@tpa-1882|Transfer of Property Act, 1882|C|in_force|2
A West Bengal amendments
@sra-1963|Specific Relief Act, 1963|C|in_force|2
> Specific Relief Act, 1877
A Specific Relief (Amendment) Act, 2018
N Commencement notification
@arbitration-1996|Arbitration and Conciliation Act, 1996|C|in_force|2
> Arbitration Act, 1940
> Arbitration (Protocol and Convention) Act, 1937
> Foreign Awards (Recognition and Enforcement) Act, 1961
A Amendment Acts 2015, 2019 and 2021
N Commencement notifications
S Schedules
A Mediation Act, 2023: consequential amendments
@registration-1908|Registration Act, 1908|C|in_force|2
A West Bengal amendments
R West Bengal Registration Rules, 1962
@stamp-1899|Indian Stamp Act, 1899 (with West Bengal amendments)|C|in_force|2
S Schedule I
S West Bengal Schedule IA
A West Bengal amendments
R West Bengal Stamp rules
A Finance Act amendments
@succession-1925|Indian Succession Act, 1925|C|in_force|2
@hsa-1956|Hindu Succession Act, 1956|C|in_force|2
A Hindu Succession (Amendment) Act, 2005
A State amendments
@companies-2013|Companies Act, 2013|C|in_force|2
> Companies Act, 1956
N Commencement notifications (section-wise)
R Companies Rules, 2014 and allied rules
R NCLT Rules, 2016
R NCLAT Rules, 2016
O Removal of Difficulties Orders
A Amendment Acts 2015, 2017, 2019 and 2020
@ibc-2016|Insolvency and Bankruptcy Code, 2016|C|in_force|2
- Presidency-Towns Insolvency Act, 1909
- Provincial Insolvency Act, 1920
N Commencement notifications (section-wise)
A Amendment Acts 2018 to 2021 and later
G IBBI Regulations
R Insolvency and Bankruptcy (Application to Adjudicating Authority) Rules, 2016
@sarfaesi-2002|SARFAESI Act, 2002|C|in_force|2
R Security Interest (Enforcement) Rules, 2002
A Amendment Acts
N Notifications specifying financial institutions and thresholds
@rddbfi-1993|Recovery of Debts and Bankruptcy Act, 1993|C|in_force|2
R Debts Recovery Tribunal (Procedure) Rules, 1993
R Debts Recovery Appellate Tribunal (Procedure) Rules, 1994
N Pecuniary limit notification
@cpa-2019|Consumer Protection Act, 2019|C|in_force|1
> Consumer Protection Act, 1986||2020-07-20
N Commencement notifications
R Consumer Protection (Consumer Disputes Redressal Commissions) Rules, 2020
R Consumer Protection (Jurisdiction of the District, State and National Commission) Rules, 2021
R Consumer Protection (E-Commerce) Rules, 2020
R Consumer Protection (Mediation) Rules, 2020
G Consumer Disputes Redressal Commission Regulations, 2020
R West Bengal rules
@pca-1988|Prevention of Corruption Act, 1988|C|in_force|2
> Prevention of Corruption Act, 1947
A Prevention of Corruption (Amendment) Act, 2018
A Lokpal and Lokayuktas Act, 2013: consequential amendments
@ndps-1985|Narcotic Drugs and Psychotropic Substances Act, 1985|C|in_force|2
R NDPS Rules, 1985
N Notification of small and commercial quantities
N Notifications adding substances
A Amendment Acts 1989, 2001, 2014 and 2021
@pmla-2002|Prevention of Money-laundering Act, 2002|C|in_force|2
S Schedule (Parts A, B and C)
R Prevention of Money-laundering (Maintenance of Records) Rules, 2005 and other rules
A Finance Act amendments
N Notifications of reporting entities
@pocso-2012|Protection of Children from Sexual Offences Act, 2012|C|in_force|2
R POCSO Rules, 2020
A Amendment Act, 2019
@dv-2005|Protection of Women from Domestic Violence Act, 2005|C|in_force|2
R Protection of Women from Domestic Violence Rules, 2006
N Commencement notification
@hma-1955|Hindu Marriage Act, 1955|C|in_force|2
R West Bengal Hindu Marriage Registration Rules
R Calcutta High Court rules under the Act
@mva-1988|Motor Vehicles Act, 1988|C|in_force|2
> Motor Vehicles Act, 1939
A Motor Vehicles (Amendment) Act, 2019 with section-wise notifications
R Central Motor Vehicles Rules, 1989
R West Bengal Motor Vehicles Rules, 1989
N Compensation notifications (Second Schedule)
@it-2025|Income-tax Act, 2025|C|in_force|1
> Income-tax Act, 1961|it-1961|2026-04-01
A Finance Acts amending the 2025 Act
R Income-tax Rules under the 2025 Act
N Commencement and transitional notifications
@it-1961|Income-tax Act, 1961|C|repealed|4
< Income-tax Act, 2025|it-2025|2026-04-01
R Income-tax Rules, 1962
@cgst-2017|Central Goods and Services Tax Act, 2017|C|in_force|2
N Commencement notifications (section-wise)
A CGST (Amendment) Act, 2018 and Finance Acts from 2019
R Central Goods and Services Tax Rules, 2017
A Integrated Goods and Services Tax Act, 2017
A Goods and Services Tax (Compensation to States) Act, 2017
A West Bengal Goods and Services Tax Act, 2017
N Rate and exemption notifications
@code-wages-2019|Code on Wages, 2019|C|in_force|1
- Payment of Wages Act, 1936
- Minimum Wages Act, 1948
- Payment of Bonus Act, 1965
- Equal Remuneration Act, 1976
N Commencement notifications
R Code on Wages (Central) Rules
R West Bengal rules under the Code
N Floor wage and minimum wage notifications
@code-ir-2020|Industrial Relations Code, 2020|C|in_force|1
- Trade Unions Act, 1926
- Industrial Employment (Standing Orders) Act, 1946
- Industrial Disputes Act, 1947
N Commencement notifications
R Industrial Relations (Central) Rules
O Model standing orders
R West Bengal rules under the Code
@code-ss-2020|Code on Social Security, 2020|C|in_force|1
- Employees' Compensation Act, 1923
- Employees' State Insurance Act, 1948
- Employees' Provident Funds and Miscellaneous Provisions Act, 1952
- Employment Exchanges (Compulsory Notification of Vacancies) Act, 1959
- Maternity Benefit Act, 1961
- Payment of Gratuity Act, 1972
- Cine-Workers Welfare Fund Act, 1981
- Building and Other Construction Workers' Welfare Cess Act, 1996
- Unorganised Workers' Social Security Act, 2008
N Commencement notifications
S Schedules 1 to 7
R Central rules and schemes (EPF, EPS, EDLI, ESI)
R West Bengal rules under the Code
@code-osh-2020|Occupational Safety, Health and Working Conditions Code, 2020|C|in_force|1
- Factories Act, 1948
- Plantations Labour Act, 1951
- Mines Act, 1952
- Working Journalists and other Newspaper Employees (Conditions of Service) and Miscellaneous Provisions Act, 1955
- Working Journalists (Fixation of Rates of Wages) Act, 1958
- Motor Transport Workers Act, 1961
- Beedi and Cigar Workers (Conditions of Employment) Act, 1966
- Contract Labour (Regulation and Abolition) Act, 1970
- Sales Promotion Employees (Conditions of Service) Act, 1976
- Inter-State Migrant Workmen (Regulation of Employment and Conditions of Service) Act, 1979
- Cine-Workers and Cinema Theatre Workers (Regulation of Employment) Act, 1981
- Dock Workers (Safety, Health and Welfare) Act, 1986
- Building and Other Construction Workers (Regulation of Employment and Conditions of Service) Act, 1996
N Commencement notifications
S Schedules
R Central rules under the Code
R West Bengal rules under the Code
@rti-2005|Right to Information Act, 2005|C|in_force|2
> Freedom of Information Act, 2002
A Right to Information (Amendment) Act, 2019
A Digital Personal Data Protection Act, 2023: amendment to the Act
R Right to Information Rules, 2012
R West Bengal RTI Rules
@rfctlarr-2013|Right to Fair Compensation and Transparency in Land Acquisition, Rehabilitation and Resettlement Act, 2013|C|in_force|2
> Land Acquisition Act, 1894||2014-01-01
N Commencement notification
O Removal of Difficulties Order, 2015
R Social Impact Assessment and Consent Rules, 2014
R Compensation, Rehabilitation and Resettlement and Development Plan Rules, 2015
N West Bengal rules and notifications
@wbao-1972|West Bengal Apartment Ownership Act, 1972|WB|in_force|2
R Rules under the Act
B Bye-laws of an association of apartment owners
A Amendment Acts
C Circulars and notifications
@wb-state-laws|West Bengal State Acts and Rules (being listed)|WB|in_force|3
@ipc-1860|Indian Penal Code, 1860|C|repealed|4
< Bharatiya Nyaya Sanhita, 2023|bns-2023|2024-07-01
@crpc-1973|Code of Criminal Procedure, 1973|C|repealed|4
< Bharatiya Nagarik Suraksha Sanhita, 2023|bnss-2023|2024-07-01
@iea-1872|Indian Evidence Act, 1872|C|repealed|4
< Bharatiya Sakshya Adhiniyam, 2023|bsa-2023|2024-07-01
`.trim().split('\n');

const yearOf = (n) => { const m = String(n).match(/(\d{4})\)?\s*(?:\(|$|and|with)/) || String(n).match(/,\s*(\d{4})/); return m ? +m[1] : null; };
const acts = []; let cur = null;
for (const ln of SRC) {
  if (ln[0] === '@') { const [id, name, j, tag, wave] = ln.slice(1).split('|'); cur = { id, name, year: yearOf(name), jur: j === 'WB' ? 'WB' : 'C', tag, wave: +wave, replaces: [], replaced_by: [], repeals: [], children: [] }; acts.push(cur); continue; }
  const c = ln[0], rest = ln.slice(2);
  if (c === '>' || c === '<') { const [name, id, wef] = rest.split('|'); (c === '>' ? cur.replaces : cur.replaced_by).push({ name, id: id || null, wef: wef || null }); }
  else if (c === '-') cur.repeals.push({ name: rest });
  else if (K[c]) { const n = cur.children.filter((x) => x.kind === K[c]).length + 1; cur.children.push({ id: cur.id + '.' + K[c] + n, kind: K[c], title: rest }); }
  else throw new Error('bad line: ' + ln);
}
// every replaced_by on one side must be matched by replaces on the other (two-way links)
const by = Object.fromEntries(acts.map((a) => [a.id, a]));
for (const a of acts) {
  for (const r of a.replaces) if (r.id && by[r.id] && !by[r.id].replaced_by.some((x) => x.id === a.id)) by[r.id].replaced_by.push({ name: a.name, id: a.id, wef: r.wef });
  for (const r of a.replaced_by) if (r.id && by[r.id] && !by[r.id].replaces.some((x) => x.id === a.id)) by[r.id].replaces.push({ name: a.name, id: a.id, wef: r.wef });
}
const out = { version: '2026-12-15', note: 'Leads only. An item has text only after the factory publishes it (see lib/bare.js).', acts };
fs.writeFileSync(path.join(__dirname, '..', 'lib', 'baretree.json'), JSON.stringify(out, null, 1) + '\n');
console.log(acts.length + ' Acts, ' + acts.reduce((s, a) => s + a.children.length, 0) + ' instruments');
