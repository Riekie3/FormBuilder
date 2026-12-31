/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@sfb/shared"],
  reactStrictMode: true,
  output: "standalone",
  // Stop `next dev` writing its own instruction file for AI assistants.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Serve the API under the same origin as the app so a single tunnel (or
  // any single public URL) works without cross-origin CORS/cookie problems:
  // the browser only ever talks to this origin, and Next proxies /api/* to
  // the local API process. NEXT_PUBLIC_API_URL is left empty in .env.local
  // so the client uses relative "/api/..." paths that land here.
  async rewrites() {
    const apiTarget = process.env.API_PROXY_TARGET || "http://127.0.0.1:4000";
    return [{ source: "/api/:path*", destination: `${apiTarget}/api/:path*` }];
  },
};

module.exports = nextConfig;
