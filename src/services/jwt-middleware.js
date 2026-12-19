import { serverRuntimeConfig } from '@/lib/runtime-config';

const { expressjwt: jwt } = require('express-jwt');
const util = require('util');


export { jwtMiddleware };

function jwtMiddleware(req, res) {
    const middleware = jwt({
        secret: serverRuntimeConfig.secret,
        algorithms: ['HS256']
    }).unless({
        // for open access pages, add the path here. 
        path: [
            '/api/v2/authenticate'
        ]
    });

    return util.promisify(middleware)(req, res);
}