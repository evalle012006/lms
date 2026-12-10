// Binds the lor-engine to lms's own helpers. The mobile app supplies the same
// set from its copies (see aclmsapp/src/shared/lor-engine).
import moment from 'moment';
import { formatPricePhp, hasValidGroupLeader, normalizeCoMaker, safeNumber, UppercaseFirstLetter } from '@/lib/utils';
import { resolveMispayment } from '@/lib/mispayment-utils';
import { restoreRemarkFlags, withClientName } from '@/lib/remark-flags';
import { findHardRuleViolations, hardRuleMessages } from '@/lib/collection-rules';
import { resolveCsfMcbuAddOn } from '@/lib/csf-utils';
import { resolveWeeklyMcbuMinimum } from '@/lib/mcbu-target-utils';
import { mergeReloanRows } from '@/lib/reloan-rows';
import { hasActionablePreSaveRow } from '@/lib/lor-edit-mode';
import { LOR_NO_CSF_IN_REMARKS } from '@/lib/constants';
import { onlyInterestChanged, rowEditSig } from './row-sig';

export const lmsLorDeps = {
    moment, formatPricePhp, safeNumber, normalizeCoMaker, UppercaseFirstLetter, hasValidGroupLeader,
    resolveMispayment, restoreRemarkFlags, mergeReloanRows, LOR_NO_CSF_IN_REMARKS, rowEditSig, hasActionablePreSaveRow,
    onlyInterestChanged, withClientName, findHardRuleViolations, hardRuleMessages, resolveCsfMcbuAddOn, resolveWeeklyMcbuMinimum,
};
