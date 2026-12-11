import {
    initialDateOfRelease, dateOfReleaseRange, mapClientList, mapComakerList, slotOptions, clientListParams,
    defaultMcbu, groupLeaderMcbu, nextPnNumber, guarantorFromClient, checkLoanHistory, ciBlockMessage,
    buildNewLoan, loanFormErrors, comakerWarning,
} from '@/lib/loan-engine';

const settings = {
    admissionFee: 100, lrfRate: 0.01, cbhbFee: 50, addHospitalization: 20, otherPassbookFee: 30, otherPictureFee: 40,
    serviceChargeRate: 1.2, loanDailyLimit: 50000, loanWeeklyLimit: 100000, mcbuCsfMCBUForNM: 500,
    minWeeklyMcbuCollection: 50, minDailyMcbuWithdrawalGL: 300, minWeeklyMcbuWithdrawalGL: 400,
};
const user = { _id: 'u1', designatedBranchId: 'b1', designatedBranch: 'B01' };
const dailyGroup = { _id: 'g1', name: 'group one', loanOfficerId: 'lo1', occurence: 'daily', branchId: 'b1', availableSlots: [3, 1, 2] };
const baseValues = {
    principalLoan: 10000, loanCycle: 1, mcbu: 0, pnNumber: 'B01-12-11-001', guarantorFirstName: 'Ana',
    guarantorLastName: 'Cruz', ciName: 'CI', status: 'pending', dateOfRelease: '',
};
const ctx = (over = {}) => ({
    currentUser: user, currentDate: '2026-12-11', transactionSettings: settings, currentBranch: { _id: 'b1', name: 'Branch 1' },
    branchList: [], group: dailyGroup, selectedGroupId: 'g1', clientId: 'c1', clientType: 'pending', fromCI: false,
    groupLeader: false, slotNo: 2, loanTerms: 60, loWeeklyScheduleType: 'standard', initialDateRelease: '2026-12-15',
    coMakerPending: false, selectedCoMaker: null, comakerList: [], client: { firstName: 'Juan', lastName: 'Dela Cruz' },
    hasGuarantorPhoto: false, hasGuarantorId: false, ...over,
});

describe('loan-engine dates', () => {
    test('Friday releases on Tuesday (skips the weekend)', () => {
        expect(initialDateOfRelease('2026-12-11', [])).toBe('2026-12-15');
    });
    test('a holiday pushes the release a day later', () => {
        expect(initialDateOfRelease('2026-12-11', ['12-15'])).toBe('2026-12-16');
    });
    test('daily range ends 8 days later on the next working day', () => {
        const { minDate, maxDate } = dateOfReleaseRange({ currentDate: '2026-12-09', groupOccurence: 'daily' });
        expect(minDate.getDate()).toBe(9);
        expect(maxDate.getDate()).toBe(17);
    });
});

describe('loan-engine lists and defaults', () => {
    test('reloan client list carries the loan and sorts by slot', () => {
        const out = mapClientList('advance', [
            { slotNo: 5, _id: 'l5', client: { _id: 'c5', firstName: 'b', lastName: 'z' } },
            { slotNo: 1, _id: 'l1', client: { _id: 'c1', firstName: 'a', lastName: 'y' } },
        ]);
        expect(out.map(c => c.value)).toEqual(['c1', 'c5']);
        expect(out[0].loans[0]._id).toBe('l1');
        expect(out[0].loans[0].client).toBeUndefined();
    });
    test('co-maker labels', () => {
        expect(mapComakerList([{ slotNo: 4, client: { _id: 'x', lastName: 'Reyes', firstName: 'Ana' } }])[0].label).toBe('SLOT 4 — REYES, ANA');
    });
    test('slots: reloan keeps its own slot', () => {
        expect(slotOptions({ group: dailyGroup, clientType: 'advance', slotNo: 9 })).toEqual([1, 2, 3, 9]);
    });
    test('prospect list is limited to the LO for an LO', () => {
        expect(clientListParams('pending', { rep: 4, currentUserId: 'u1', groupId: 'g1' }).loId).toBe('u1');
    });
    test('MCBU defaults', () => {
        expect(defaultMcbu('weekly', 'standard', settings)).toBe(50);
        expect(defaultMcbu('weekly', 'accelerated', settings)).toBe(0);
        expect(groupLeaderMcbu('daily', settings)).toBe(300);
    });
    test('PN number', () => {
        expect(nextPnNumber({ data: [{ maxNumber: 6 }] }, 'B01', '2026-12-11')).toBe('B01-12-11-007');
    });
    test('guarantor prefill ignores legacy "."', () => {
        expect(guarantorFromClient({ guarantorFirstName: '' }, { guarantorFirstName: '.', address: 'Here' }))
            .toMatchObject({ guarantorFirstName: '', guarantorAddress: 'Here' });
    });
});

describe('loan-engine checks', () => {
    test('pending loan blocks', () => {
        expect(checkLoanHistory([{ status: 'pending' }]).error).toMatch(/pending loan application/);
    });
    test('unpaid reloan blocks', () => {
        expect(checkLoanHistory([{ status: 'active', prevLoanId: 'p', noOfPayments: 0 }]).error).toMatch(/no payment yet/);
    });
    test('CI gate only for v2 non-prospects', () => {
        expect(ciBlockMessage({ clientType: 'pending', clientFlowVersion: 'v2' })).toBeNull();
        expect(ciBlockMessage({ clientType: 'advance', clientFlowVersion: 'v2', ciStatus: { hasCI: false } })).toMatch(/no approved CI/);
    });
    test('co-maker self check', () => {
        expect(comakerWarning({ success: true, selfCoMaker: true }).block).toBeTruthy();
    });
});

describe('loan-engine new loan', () => {
    test('daily prospect, cycle 1', () => {
        const { values, error } = buildNewLoan(baseValues, ctx());
        expect(error).toBeUndefined();
        expect(values).toMatchObject({
            dateOfRelease: '2026-12-15', loanFor: 'tomorrow', loId: 'lo1', occurence: 'daily', branchId: 'b1',
            branchName: 'Branch 1', loanTerms: 60, activeLoan: 200, loanBalance: 12000, amountRelease: 12000,
            admissionCollection: 100, lrfCollection: 100, otherPictureCollection: 40, status: 'pending',
            fullName: 'DELA CRUZ, JUAN', coMaker: null, coMakerId: null, slotNo: 2,
        });
        expect(values.mode).toBeUndefined();
    });
    test('reloan links the old loan and skips first-cycle fees', () => {
        const { values } = buildNewLoan({ ...baseValues, loanCycle: 3 }, ctx({ clientType: 'advance', selectedLoanId: 'old1' }));
        expect(values).toMatchObject({ mode: 'advance', oldLoanId: 'old1', advanceTransaction: true, admissionCollection: 0, otherPictureCollection: 0 });
    });
    test('weekly standard uses 24 weeks and needs the minimum MCBU', () => {
        const g = { ...dailyGroup, occurence: 'weekly', weeklyScheduleType: 'standard', day: 'Monday' };
        expect(buildNewLoan(baseValues, ctx({ group: g })).error).toBe('Invalid MCBU. Please enter at least 50.');
        const { values } = buildNewLoan({ ...baseValues, mcbu: 50 }, ctx({ group: g }));
        expect(values).toMatchObject({ loanTerms: 24, activeLoan: 500, groupDay: 'Monday', weeklyScheduleType: 'standard' });
    });
    test('principal rules', () => {
        expect(buildNewLoan({ ...baseValues, principalLoan: 10500 }, ctx()).error).toBe('Principal loan must be divisible by 1,000.');
        expect(buildNewLoan({ ...baseValues, principalLoan: 60000 }, ctx()).error).toMatch(/Maximum is/);
        expect(buildNewLoan({ ...baseValues, principalLoan: 5000 }, ctx({ loanTerms: 100 })).error).toMatch(/100-day/);
    });
    test('v2 branch needs guarantor photos', () => {
        const b = { _id: 'b1', clientFlowVersion: 'v2' };
        expect(buildNewLoan(baseValues, ctx({ currentBranch: b })).error).toBe('Please upload a Guarantor Photo.');
        expect(buildNewLoan(baseValues, ctx({ currentBranch: b, hasGuarantorPhoto: true })).error).toBe('Please upload a Guarantor Valid ID photo.');
    });
    test('co-maker stored as slot string and id', () => {
        const { values } = buildNewLoan(baseValues, ctx({ selectedCoMaker: 'c9', comakerList: [{ value: 'c9', clientId: 'c9', slotNo: 9 }], coMakerPending: true }));
        expect(values).toMatchObject({ coMaker: '9', coMakerId: 'c9', coMakerPending: false, coMakerPendingName: null });
    });
    test('form errors', () => {
        expect(loanFormErrors({ principalLoan: 4000 })).toMatchObject({ principalLoan: 'Principal loan should be 5,000 or greater', clientId: 'Please select a client' });
    });
});

describe('isSharedLoanEngine switch', () => {
    const { isSharedLoanEngine } = require('@/lib/loan-engine');
    const saved = process.env.NEXT_PUBLIC_LOAN_ENGINE;
    afterEach(() => { process.env.NEXT_PUBLIC_LOAN_ENGINE = saved; });
    it('is off unless NEXT_PUBLIC_LOAN_ENGINE=shared', () => {
        delete process.env.NEXT_PUBLIC_LOAN_ENGINE;
        expect(isSharedLoanEngine()).toBe(false);
        process.env.NEXT_PUBLIC_LOAN_ENGINE = 'shared';
        expect(isSharedLoanEngine()).toBe(true);
    });
});
