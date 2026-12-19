// Replaces next/config (deprecated, removed in Next.js 16). Secrets are read lazily from process.env at call time.
export const serverRuntimeConfig = {
    get secret() { return process.env.STAFF_JWT_SECRET; },
    get clientSecret() { return process.env.CLIENT_JWT_SECRET; },
};

// NEXT_PUBLIC_* must be referenced literally so Next inlines it into the client bundle.
export const publicRuntimeConfig = {
    apiUrl: process.env.NEXT_PUBLIC_API_URL,
};
