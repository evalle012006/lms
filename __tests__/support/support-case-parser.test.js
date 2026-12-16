import { parseReport, detectConcern } from '@/lib/support-case-parser';

describe('detectConcern', () => {
    test.each([
        ['CSF IN shows 15 but should be 0', 'csf-in'],
        ['Please revert offset of client', 'revert-offset'],
        ['CSF adjustment 45 to 40', 'csf-adjust'],
        ['Hindi ma-lock LO2', 'lock'],
        ['Wrong Beginning Balance 15198', 'branch-money'],
        ['EE/ER under management expenses', 'branch-money'],
        ['Wtax not showing in DCS', 'branch-money'],
        ['remove MCBU deposit 3000', 'mcbu'],
        ['hello', 'other'],
    ])('%s', (t, c) => expect(detectConcern(t)).toBe(c));
});

describe('parseReport', () => {
    test('full report', () => {
        const p = parseReport('B096 Cabadbaran\n2026-12-03\nLMS Concern: revert offset\nLO1\nGroup: magenta\nSL# 5\nName: Cayanga Abegail');
        expect(p).toMatchObject({ branchCode: 'B096', branchName: 'Cabadbaran', lo: 'LO1', group: 'magenta', slot: '5', client: 'Cayanga Abegail', date: '2026-12-03', concern: 'revert-offset' });
    });
    test('zero padded and lowercase', () => {
        const p = parseReport('B0160 Santiago, can\'t lock Lo2');
        expect(p.branchCode).toBe('B160'); expect(p.lo).toBe('LO2'); expect(p.concern).toBe('lock');
    });
    test('empty input', () => expect(parseReport('')).toMatchObject({ branchCode: '', concern: 'other' }));
});

import { parseReports, normBranchCode } from '@/lib/support-case-parser';
describe('parseReports', () => {
    test('normBranchCode', () => { expect(normBranchCode('B0244')).toBe('B244'); expect(normBranchCode('b44')).toBe('B044'); expect(normBranchCode('B0127')).toBe('B127'); expect(normBranchCode('B005')).toBe('B005'); });
    test('Pasig: two clients under LO5, one under LO4', () => {
        const t = `B005\n Pasig 1 \nGood Evening ma'am/sir June 5, 2026\n\nLms Concern: nawala po yung MCBU \n\nLO4\nGroup:zeus\nSlot#3\nMCBU: 900✅\n\n\nLo5\nBoron group \n\n#6\nMcbu disbalance \nLms:,1635❌\nManual:1620✅\nLoan balance \nLms:1320❌\nManual-1440✅\n\n#13\n\nMcbu balance \nLms:1780❌\nManual:1765✅\nLoan balance \nLms:1540❌\nManual:1680✅\n\nThank you \n\nMark tojon \nActing Branch Manager`;
        const r = parseReports(t);
        expect(r.branchCode).toBe('B005'); expect(r.items).toHaveLength(3);
        expect(r.items[0]).toMatchObject({ lo: 'LO4', group: 'zeus', slot: '3' }); expect(r.items[0].targets.mcbu.right).toBe(900);
        expect(r.items[1]).toMatchObject({ lo: 'LO5', group: 'Boron', slot: '6' }); expect(r.items[1].targets.mcbu).toMatchObject({ wrong: 1635, right: 1620 });
        expect(r.items[2].slot).toBe('13'); expect(r.items[2].targets.mcbu.right).toBe(1765); expect(r.items[2].note).toMatch(/1680/);
        expect(r.reportedBy).toBe('Mark tojon');
    });
    test('Angeles: group on its own line, slot with name, interest', () => {
        const r = parseReports(`B007 Angeles\nGood evening ma'am/sir\nDecember 4, 2026\n\nLMS concern- nawala po ang MCBU interest ng client\n\nLo13\nMockingbird\nSlot 1- Josephine Magsino\nMCBU Interest- 342✅\n\nFlamingo\nSlot4- Demet Lacanlale\nMCBU interest-41✅\n\nthank you`);
        expect(r.date).toBe('2026-12-04'); expect(r.items).toHaveLength(2);
        expect(r.items[0]).toMatchObject({ lo: 'LO13', group: 'Mockingbird', slot: '1', client: 'Josephine Magsino', concern: 'mcbu-interest' });
        expect(r.items[1]).toMatchObject({ lo: 'LO13', group: 'Flamingo', slot: '4', client: 'Demet Lacanlale' }); expect(r.items[1].targets.mcbuInterest.right).toBe(41);
    });
    test('Bacolod: values before the LO block', () => {
        const r = parseReports(`B099 BACOLOD 1\nDecember 4, 2026\n\nLMS concern: SUMUBRA PO YUNG MCBU INTEREST NYA.\n\nMCBU -1525✅\nMCBU-1557❌\n\n\nLO7\nGroup Name:MOCKINGBIRD\nNAME CLIENT:JESSICA ROSAL\nSlot #:6\n\nthank you`);
        expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ lo: 'LO7', group: 'MOCKINGBIRD', slot: '6', client: 'JESSICA ROSAL' });
    });
    test('Alaminos: two clients, name format "Surname, First"', () => {
        const r = parseReports(`B0127 Alaminos Branch\nDecember 4, 2026\nLMS concern: may discrepancy po sa mcbu ni client\n\nLO8\nPuffin group\nSl#7\nName: Corona, Joselyn\nMcbu: 250❌ 150✅\n\n\nLO9\nStringray group\nSl#1\nName: Intia, Nida\nMcbu: 660❌ 1160✅\n\nthank you`);
        expect(r.branchCode).toBe('B127'); expect(r.items).toHaveLength(2);
        expect(r.items[0]).toMatchObject({ lo: 'LO8', group: 'Puffin', slot: '7', client: 'Corona, Joselyn' }); expect(r.items[0].targets.mcbu).toMatchObject({ wrong: 250, right: 150 });
        expect(r.items[1].targets.mcbu.right).toBe(1160);
    });
    test('missing account and loan release are not-handled concerns', () => {
        expect(parseReports(`B0127 Alaminos\nLMS concern: nawala po account ni client\nLO6\nCanada group\nSl#11\nName: Alvarez, Lenny`).items[0]).toMatchObject({ concern: 'missing-record', lo: 'LO6', slot: '11' });
        const r = parseReports(`B073 Talamban Branch\nDecember 4, 2026\nLMS concern: nawala po Yung loan release\n\ngroup name : pink\nSlot #:14\nMinoza george\n\nthank you`);
        expect(r.items[0]).toMatchObject({ concern: 'missing-record', group: 'pink', slot: '14', client: 'Minoza george' });
    });
});

describe('parseReports - 2026-12-08 samples', () => {
    test('beginning balance with tick marks is a not-handled branch-money case', () => {
        const r = parseReports(`B0265 Malitbog Branch\nDecember 8, 2026\n\nLms concern: Beginning Balance is 0 po dapat.\n\nBeginning balance:0✓\n                           (12574)×\n\nThank you.\n\nMARCELINO V Seropia\nActing Branch Manager`);
        expect(r.branchCode).toBe('B265'); expect(r.concern).toBe('branch-money'); expect(r.items[0].concern).toBe('branch-money'); expect(r.reportedBy).toBe('MARCELINO V Seropia');
    });
    test('Moncada: second client has no LO line', () => {
        const r = parseReports(`B169 Moncada\nDecember 7, 2026\n\nLms concern: Discrepancy of 91 pesos sa MCBU Balance.229144✅ 229235❌\n\nL05\nGroup: Eagle\nSlot: 3\nConcern: MCBU: 715❌  MCBU 724✅\n\n\nGroup:Eagle\nSlot: 4\nMCBU 3615❌ MCBU 3515✅\n\nThank you.\n\nBENJO DE GUZMAN\nActing Area Manager`);
        expect(r.items).toHaveLength(2);
        expect(r.items[0]).toMatchObject({ lo: 'LO5', group: 'Eagle', slot: '3', concern: 'mcbu' }); expect(r.items[0].targets.mcbu).toMatchObject({ wrong: 715, right: 724 });
        expect(r.items[1]).toMatchObject({ lo: 'LO5', slot: '4' }); expect(r.items[1].targets.mcbu).toMatchObject({ wrong: 3615, right: 3515 });
    });
    test('Labuan: interest ran for an offset client is NOT a revert-offset', () => {
        const r = parseReports(`B025 Labuan Branch\nDecember 8, 2026\n\nLms concern: nag run Po Ang MCBU interest offset client\n\nL08\nGroup Name: Chevrolet\nSlot #: 6\n\nThank you.`);
        expect(r.items[0]).toMatchObject({ lo: 'LO8', group: 'Chevrolet', slot: '6', concern: 'mcbu-interest' });
    });
    test('Cabadbaran: dated adjustment, value on the next line with a different tick', () => {
        const r = parseReports(`B096 CABADBARAN\nDecember 8, 2026\n\nLms concern: MCBU ADJUSTMENT DATED 12-07-26\n\nLo2\nGROUP: NEPTUNE\nSL#:1\nNAME: JULIET SANGCO\nMCBU:1000❌\n            1100✔\n\nThank you.`);
        expect(r.date).toBe('2026-12-07'); expect(r.items[0]).toMatchObject({ lo: 'LO2', group: 'NEPTUNE', slot: '1', client: 'JULIET SANGCO' }); expect(r.items[0].targets.mcbu).toMatchObject({ wrong: 1000, right: 1100 });
    });
    test('missing name and undisplayed loan release are missing-record', () => {
        const a = parseReports(`B0115 Barili Branch\nDecember 7, 2026\nLMS Concern: na wla po yung pangalan ng client\n\nLo1\nGroup name: Red\nName: padillo, canine Carlo\nSl#: 8\n\nThank you!`);
        expect(a.branchCode).toBe('B115'); expect(a.items[0]).toMatchObject({ concern: 'missing-record', lo: 'LO1', group: 'Red', slot: '8', client: 'padillo, canine Carlo' });
        const b = parseReports(`B0187 Tinambac\nDecember 7, 2026\nLMS Concern: undisplayed loan release\n\nLO1\nGroup name: Mocha\nSlot #:1\nName: Leus San Andres\n\nThank you!`);
        expect(b.items[0]).toMatchObject({ concern: 'missing-record', group: 'Mocha', client: 'Leus San Andres' });
    });
});

test('Taguig: wrong CSF with ❎ / ✅ on separate lines', () => {
    const r = parseReports(`B013 Taguig I\nGood evening po Sir\nDecember 9,2026\n\n\nLMS CONCERN: Mali po yong CSF.\n\nCSF: 80❎\n          820✅\n\n\n\nL05\nGroup: Carbon\nSl#12\nName: Pesquira mary ann\n\nThank you.\n\nJohn Bon Lincoln Saludez\nActing Branch Manager\nB013 Taguig l`);
    expect(r.date).toBe('2026-12-09'); expect(r.reportedBy).toBe('John Bon Lincoln Saludez');
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ lo: 'LO5', group: 'Carbon', slot: '12', client: 'Pesquira mary ann', concern: 'csf-adjust' });
    expect(r.items[0].targets.csf).toMatchObject({ wrong: 80, right: 820 });
});

import { parseBatch } from '@/lib/support-case-parser';
describe('parseBatch - several reports pasted together (2026-12-09)', () => {
    const t = `B014 Taguig II \nGood afternoon ma'am/sir\nDecember 9,2026\n\nLMS CONCERN: pa remove po ng LFR, CBHB, AD HOSP. gawa ng cancel release po\n\nL05\nGroup: sulfur\nSl#25\nName: alberca, divina\n180,210,100❎ \n\nLms concern : ayaw pong mapalitan ng matured past due\n\nLo6\nGroup: Italy\nSl#1\nName: Magboo, Marites \nMatured past due ✅\nPast due❎ \n\nThank you \n\nMary Ann Baliao \nBranch Manager\n\n\nB012 upper calarian Branch \nGood afternoon ma'am/sir\nDecember 9,2026\n\nLMS CONCERN: Mali po Ang Admission fee,LFR,Cbhb,addhos \n\nL012\nGroup-crane\n Addmis-100✅\nLRF:360✅\nCbhb:420✅\nAdhos:150✅\n\nThank you\n\nNadzma asid  \nBranch Manager\n\nB025 Labuan branch \nGood afternoon ma'am/sir\nDecember 9,2026\n\nLMS CONCERN: di Po ma withdraw Ang group leader release Po Ngayon. tapos Mali Po Ang csf collection (385✅)(350❌).\n\nLO8\nGroup Name: Peugeot \nSlot #: 1\n\nThank you \n\nJunmar Castillo \nActing Branch Manager\n\n\nB012 Upper Calarian Branch \nGood afternoon ma'am/sir\nDecember 9,2026\n\nLMS CONCERN: sobra Ang Csf in \n\nLo4\nGroup-Artemis \nCsf in-50\n\nThank you \n\nNadzma asid \nBranch Manager`;
    test('splits into 5 items with their own branch and concern', () => {
        const r = parseBatch(t);
        expect(r.items.map((i) => [i.branchCode, i.lo, i.group, i.slot, i.concern])).toEqual([
            ['B014', 'LO5', 'sulfur', '25', 'loan-fees'],
            ['B014', 'LO6', 'Italy', '1', 'remarks'],
            ['B012', 'LO12', 'crane', '', 'loan-fees'],
            ['B025', 'LO8', 'Peugeot', '1', 'csf-adjust'],
            ['B012', 'LO4', 'Artemis', '', 'csf-in'],
        ]);
        expect(r.items[3].targets.csfCollection).toMatchObject({ wrong: 350, right: 385 }); expect(r.items[3].note).toMatch(/withdraw/);
        expect(r.items[4].extra).toBe(50); expect(r.items[0].client).toBe('alberca, divina'); expect(r.items[0].reportedBy).toBe('Mary Ann Baliao');
    });
    test('a repeated signature line does not start a new report', () => {
        const r = parseBatch(`B013 Taguig I\nDecember 9,2026\nLMS CONCERN: Mali po yong CSF.\nL05\nGroup: Carbon\nSl#12\nName: Pesquira mary ann\nThank you.\nJohn B\nActing Branch Manager\nB013 Taguig l`);
        expect(r.items).toHaveLength(1);
    });
});

import { expandSlots } from '@/lib/support-case-parser';
describe('2026-12-11/12 samples', () => {
    test('expandSlots', () => {
        expect(expandSlots('8 to 11')).toEqual(['8', '9', '10', '11']); expect(expandSlots('15 at 16')).toEqual(['15', '16']);
        expect(expandSlots('1, 14, 15, 17')).toEqual(['1', '14', '15', '17']); expect(expandSlots('5')).toEqual(['5']);
    });
    test('Barili: slot ranges and lists become one item per slot, concern is a report issue', () => {
        const r = parseBatch(`B0115 Barili Branch\nGoodevening Maam/Sir, dec 11, 2026.\n\nLms Concern: Hindi po nag show sa BBC ang mga Excess ng delinquent n na offset po\n\nLo1\nGroup: Orange\nName:James Ian alegarbes\nSlot#13\n\nLo1\nGroup name:red\n Slot#-8 to 11\n\nLo2\nGroup name: Venus\nSlot#-15 at 16\n\nGroup name: earth\nSl#: 5\n\nLo3\nGroup name: Pansy\nSl#: 1, 14, 15, 17\n\nSalamat po!\n\nJennelyn D Cabillan\nActing Branch Manager`);
        expect(r.items.map((i) => `${i.lo}/${i.group}/${i.slot}`)).toEqual(['LO1/Orange/13', 'LO1/red/8', 'LO1/red/9', 'LO1/red/10', 'LO1/red/11', 'LO2/Venus/15', 'LO2/Venus/16', 'LO2/earth/5', 'LO3/Pansy/1', 'LO3/Pansy/14', 'LO3/Pansy/15', 'LO3/Pansy/17']);
        expect(r.items[0].client).toBe('James Ian alegarbes'); expect(r.items.every((i) => i.concern === 'branch-money')).toBe(true);
    });
    test('San Fernando: MCBU and CSF given without tick marks', () => {
        const r = parseBatch(`B004 San Fernando I (Dolores)\nDecember 11, 2026\n\nLMS CONCERN: Nawala po ang MCBU at CSF\n\nLO1\nGroup: Red\nSlot#:1\nName: Janet Lucas\nMCBU:3450\nCSF:1095\n\nThank you\n\nRyan Reyes\nActing Branch Manager`);
        expect(r.items[0]).toMatchObject({ lo: 'LO1', group: 'Red', slot: '1', client: 'Janet Lucas' });
        expect(r.items[0].targets.mcbu.right).toBe(3450); expect(r.items[0].targets.csf.right).toBe(1095);
    });
    test('Iriga: two concerns, "Group # slot" on one line', () => {
        const r = parseBatch(`B188 Iriga\nDecember 11, 2026\n\nLMS CONCERN: Nawala  ang MCBU return Amount\nLO3\nMercury # 2\nName: Rosita Monte\nAmount:1485\n\nNawala ang Active Loan\nUranus #7\nRofa Angela Bautista\nActive Loan:9600\n\nThank you\n\nLenny Jean Tarroza\nArea  Manager`);
        expect(r.items).toHaveLength(2);
        expect(r.items[0]).toMatchObject({ lo: 'LO3', group: 'Mercury', slot: '2', client: 'Rosita Monte', concern: 'mcbu-return' }); expect(r.items[0].targets.mcbuReturnAmt.right).toBe(1485);
        expect(r.items[1]).toMatchObject({ lo: 'LO3', group: 'Uranus', slot: '7', client: 'Rofa Angela Bautista', concern: 'active-loan' }); expect(r.items[1].targets.activeLoan.right).toBe(9600);
    });
    test('Labuan: branch total discrepancy is a not-handled report case', () => {
        const r = parseBatch(`B025 Labuan Branch\nDecember 12, 2026\n\nLMS CONCERN: dis balance Po ng 715 Mcbu Manual vs System (Manual Mcbu balance 313029) (System Mcbu balance 313744❌)\n\nThank you\n\nJunmar Castillo\nActing Branch Manager`);
        expect(r.items[0].concern).toBe('branch-money');
    });
});

test('"Group; Woodpecker" (semicolon typo) gives the group name without the semicolon', () => {
    const r = parseBatch ? parseBatch('B006 Mabalacat\nGood morning\nDecember 11, 2026\n\nLMS CONCERN:  Discrepancy in McBU\n\nL012\nGroup; Woodpecker\nSl# 10\nName: Mayla Lopez\nMcbu\n1350✅\n1430❎\n\nThank you.\nDivina Aviles') : null;
    const it = r.items[0];
    expect(it.group).toBe('Woodpecker');
    expect(it.lo).toBe('LO12');
    expect(it.slot).toBe('10');
    expect(it.client).toBe('Mayla Lopez');
});

import { readDates } from '@/lib/support-case-parser';
const CLAIMED = `B0243 Himamaylan 
Good afternoon maam/sir
December 14, 2026

LMS Concern: Pa bago po nang date sa Claimed list Kay Orpiada Marybeth
Date:  12/3/26 ✅.   12/14/26 ❌

unclaimed po sya nkalimutan namin etransact sa unclaimed transaction ng Dec 3.
L04
Group: Lunamoth 
sl#1 Orpiada Marybeth 

Thank You 😊 

Banessa G. Latoza 
Acting Branch Manager`;
test('a "change the date in the Claimed list" report is its own concern, with the two dates as a hint', () => {
    const r = parseBatch(CLAIMED);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ concern: 'claimed-date', lo: 'LO4', group: 'Lunamoth', slot: '1', client: 'Orpiada Marybeth', branchCode: 'B243', date: '2026-12-14' });
    expect(r.items[0].targets).toEqual({ date: { right: '2026-12-03', wrong: '2026-12-14' } });
});
test('"unclaimed" alone is not a claimed-date concern, and dates read month/day/year', () => {
    expect(detectConcern('LMS concern: unclaimed amount of offset client, date of offset 12/3')).not.toBe('claimed-date');
    expect(readDates(['Date: 12/3/26'])).toEqual({ date: { right: '2026-12-03' } });
});
