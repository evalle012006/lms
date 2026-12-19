// src/lib/dcs-server-queries.js
// Server-side helpers shared by the DCS API routes (cashbook-month, branches-summary).
import { GraphProvider } from '@/lib/graph/graph.provider';
import { gql } from 'apollo-boost';

const graph = new GraphProvider();

// `name` is pasted into the GraphQL text, so only these constants are accepted.
const ALLOWED_NAMES = ['get_daily_collection_sheet_v2', 'get_daily_collection_summary'];

export const runNamedQuery = async (name, branchId, selectedDate) => {
    if (!ALLOWED_NAMES.includes(name)) throw new Error('Unknown DCS query.');
    const response = await graph.apollo.query({
        query: gql`
            query ${name} ($args: ${name}_arguments!) {
                results: ${name}(args: $args) {
                    data
                }
            }
        `,
        variables: {
            args: { branch_id: branchId, lo_id: null, selected_date: selectedDate },
        },
        fetchPolicy: 'no-cache',
    });

    if (response.errors?.length) {
        console.error(`DCS month GraphQL errors (${name}):`, response.errors);
        throw new Error(`Failed to retrieve ${name}.`);
    }

    return { data: (response.data?.results || []).map((item) => item.data) };
};

export const mapWithLimit = async (items, limit, worker) => {
    const results = new Array(items.length);
    let next = 0;

    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await worker(items[index]);
        }
    });

    await Promise.all(runners);

    return results;
};
