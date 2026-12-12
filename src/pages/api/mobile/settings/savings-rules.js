import { clientApiHandler } from '@/services/client-api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { getMcbuWithdrawRetainConfig } from '@/lib/mcbu-withdrawal-utils';

const graph = new GraphProvider();

const CLIENT_TYPE = createGraphType('client', `
  _id
  groupLeader
`)('clients');

const LOAN_TYPE = createGraphType('loans', `
  _id
  occurence
`)('loans');

export default clientApiHandler({
    get: getSavingsRules
});

// Read-only: tells the client app how much MCBU must stay in the account
// (the "retain" balance from transactionSettings), so the Savings screen can
// show "you can withdraw up to X". Mirrors validateMcbuRetain() in
// lib/mcbu-withdrawal-utils.js: the retain value depends on whether the
// client is a group leader and whether the loan is daily or weekly, and 0
// means no minimum. Never reads an id from the request — only the verified JWT.
async function getSavingsRules(req, res) {
    try {
        const { clientId } = req.auth;

        const [[client], [latestLoan], config] = await Promise.all([
            graph.query(queryQl(CLIENT_TYPE, { where: { _id: { _eq: clientId } } }))
                .then(r => r.data?.clients ?? []).then(rows => [rows]),
            graph.query(queryQl(LOAN_TYPE, {
                where: { clientId: { _eq: clientId } },
                order_by: [{ dateGranted: 'desc' }],
                limit: 1,
            })).then(r => r.data?.loans ?? []).then(rows => [rows]),
            getMcbuWithdrawRetainConfig(),
        ]);

        if (!client) {
            return res.status(404).json({ success: false, message: 'Client record not found' });
        }

        const isGroupLeader = !!client.groupLeader;
        const occurence = latestLoan?.occurence === 'weekly' ? 'weekly' : 'daily';

        const minRetain = isGroupLeader
            ? (occurence === 'weekly' ? config.minWeeklyMcbuWithdrawalGL : config.minDailyMcbuWithdrawalGL)
            : (occurence === 'weekly' ? config.minWeeklyMcbuWithdrawal : config.minDailyMcbuWithdrawal);

        return res.status(200).json({
            success: true,
            data: { minRetain, isGroupLeader, occurence },
        });
    } catch (error) {
        console.error('mobile savings rules error:', error);
        return res.status(500).json({ success: false, message: 'Failed to load savings rules' });
    }
}
