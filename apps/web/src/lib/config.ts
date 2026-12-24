// The browser may use relative "/api/..." paths (empty NEXT_PUBLIC_API_URL,
// proxied by next.config.js), but server components run in Node, where fetch
// needs an absolute URL — so the server side resolves its own target.
export const API_URL =
  typeof window === "undefined"
    ? process.env.API_PROXY_TARGET || process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:4000"
    : (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000");
