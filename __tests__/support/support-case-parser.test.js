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
