import { GraphProvider } from '@/lib/graph/graph.provider';
import { apiHandler, scopeMode } from '@/services/api-handler';
import { gql } from 'apollo-boost';
import { resolveNativeQuery, scopeQueryFor } from '@/lib/api/native-queries';
import { findScopeViolation } from '@/lib/api/access-scope';

const graph = new GraphProvider();

// Generic reader for Hasura native queries that return a `data` jsonb column.
// Which queries and arguments are allowed is decided ONLY by src/lib/api/native-queries.js.
export default apiHandler({
    get: getData
});

async function getData(req, res) {
    const { _name, _limit, _offset, ...rawArgs } = req.query;

    const resolved = resolveNativeQuery(_name, rawArgs);
    if (resolved.error) {
        return res.status(resolved.status).json({ error: true, message: resolved.error });
    }
    const { name, entry, args } = resolved;

    // the guard in apiHandler only knows camelCase keys; check the registry's scope arguments here too
    if (req.user && scopeMode() !== 'off') {
        const violation = await findScopeViolation(req.user, { query: scopeQueryFor(entry, args) });
        if (violation) {
            console.warn(`[scope] ${scopeMode() === 'enforce' ? 'BLOCKED' : 'would block'} user=${req.user._id} data/${name} ${violation.param}=${violation.value}`);
            if (scopeMode() === 'enforce') {
                return res.status(403).json({ error: true, message: 'That record is outside your branch scope.' });
            }
        }
    }

    // `name` comes from the registry's own keys, never from the request text
    const { status, result } = await graph.apollo.query({
            query: gql`
            query ${name} ($args: ${name}_arguments!, $limit: Int, $offset: Int){
                results:${name}(args: $args, limit: $limit, offset: $offset) {
                    data
                }
            }`,
            variables: {
                args,
                offset: isNaN(+_offset) ? null : +_offset,
                limit: isNaN(+_limit) ? null : +_limit,
            }
        })
        .then(res => {
            return ({
                status: res.errors?.length ? 500 : 200,
                result: res.errors?.length ? res.errors : res.data.results.map(c => c.data)
            })
        })
        res.status(status)
            .setHeader('Content-Type', 'application/json')
            .end(JSON.stringify({
                data: result
            }));
}
