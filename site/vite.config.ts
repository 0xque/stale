import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type Connect, type Plugin } from "vite";

// Keep shared links and the live scanner available in dev and static previews.
// In production Vercel serves these same handlers as serverless functions.
const middleware: Connect.NextHandleFunction = async (req, res, next) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (/^\/scan\/[^/]+\/[^/]+\/?$/.test(url.pathname))
    req.url = "/index.html" + url.search;
  if (url.pathname !== "/api/scan" && url.pathname !== "/api/badge")
    return next();
  try {
    const bytes: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > 4096) {
        res.writeHead(413);
        res.end();
        return;
      }
      bytes.push(chunk);
    }
    const input = {
      method: req.method,
      query: Object.fromEntries(url.searchParams),
      body: bytes.length
        ? JSON.parse(Buffer.concat(bytes).toString("utf8"))
        : undefined,
    };
    const output = {
      setHeader: res.setHeader.bind(res),
      status(code: number) {
        res.statusCode = code;
        return output;
      },
      json(body: unknown) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(body));
      },
      send(body: string) {
        res.end(body);
      },
    };
    const path = resolve(
      "api",
      url.pathname === "/api/scan" ? "scan.mjs" : "badge.mjs",
    );
    const { default: handle } = await import(pathToFileURL(path).href);
    await handle(input, output);
  } catch (error) {
    if (!(error instanceof SyntaxError)) return next(error);
    res.writeHead(400);
    res.end();
  }
};

const routes: Plugin = {
  name: "stale-local-routes",
  configureServer(server) {
    server.middlewares.use(middleware);
  },
  configurePreviewServer(server) {
    server.middlewares.use(middleware);
  },
};

export default defineConfig({
  root: resolve("site"),
  publicDir: resolve("public"),
  appType: "mpa",
  plugins: [react(), routes],
  build: {
    outDir: resolve("site-dist"),
    emptyOutDir: true,
    rolldownOptions: {
      input: ["index", "404", "privacy", "terms"].map((name) =>
        resolve("site", name + ".html"),
      ),
    },
  },
});
