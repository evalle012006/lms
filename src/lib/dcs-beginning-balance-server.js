// src/lib/dcs-beginning-balance-server.js
// Server-side: effective DCS Beginning Balance (PostgreSQL does the carry-forward).
// Shared by /api/v2/dcs/beginning-balance and /api/v2/dcs/cashbook-month.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { gql } from 'apollo-boost';

const graph = new GraphProvider();

// Retrieve the effective beginning balance using a single
// Hasura Native Query.
//
// PostgreSQL handles the daily cash movements and
// carry-forward calculations.
export const calculateEffectiveBeginningBalance = async (branchId, selectedDate) => {
    const response = await graph.apollo.query({
        query: gql`
            query GetDcsEffectiveBeginningBalance($branchId: String!, $selectedDate: date!) {
                get_dcs_effective_beginning_balance(args: { branch_id: $branchId, selected_date: $selectedDate }) {
                    beginning_balance
                    source
                    has_override
                    carried_from
                }

                dcs_beginning_balances(
                    where: { branch_id: { _eq: $branchId }, balance_date: { _eq: $selectedDate } }
                    limit: 1
                ) {
                    id
                    branch_id
                    balance_date
                    beginning_balance
                    updated_by
                    updated_at
                }
            }
        `,
        variables: {
            branchId,
            selectedDate,
        },
        fetchPolicy: 'network-only',
    });

    if (response.errors?.length) {
        console.error('Effective Beginning Balance GraphQL errors:', JSON.stringify(response.errors, null, 2));

        throw new Error('Failed to retrieve the effective Beginning Balance.');
    }

    const result = response.data?.get_dcs_effective_beginning_balance?.[0];

    if (!result) {
        throw new Error('No effective Beginning Balance was returned.');
    }

    const source = result.source;

    if (source === 'carry_forward_limit') {
        return {
            source,
            hasOverride: false,
            beginningBalance: null,
            carriedFrom: result.carried_from,
            record: null,
        };
    }

    if (!['historical', 'manual', 'carried_forward'].includes(source)) {
        throw new Error('Invalid Beginning Balance source.');
    }

    const beginningBalance =
        result.beginning_balance === null || result.beginning_balance === undefined
            ? null
            : Number(result.beginning_balance);

    if (beginningBalance !== null && !Number.isFinite(beginningBalance)) {
        throw new Error('Invalid effective Beginning Balance.');
    }

    if (source !== 'historical' && beginningBalance === null) {
        throw new Error('Missing effective Beginning Balance.');
    }

    const record = source === 'manual' ? response.data?.dcs_beginning_balances?.[0] || null : null;

    return {
        source,
        hasOverride: Boolean(result.has_override),
        beginningBalance,
        record,
        ...(source === 'carried_forward' ? { carriedFrom: result.carried_from } : {}),
    };
};
