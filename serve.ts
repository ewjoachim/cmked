import fs from "node:fs/promises";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Plugin } from "vite";

const MARKDOWN = /\.(md|markdown|mdown|txt)$/i;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs);
      else if (entry.isFile() && MARKDOWN.test(entry.name)) out.push(path.relative(root, abs).split(path.sep).join("/"));
    }
  }
  await walk(root);
  return out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function resolveInRoot(root: string, rel: string | null): Promise<string> {
  if (!rel || !MARKDOWN.test(rel)) throw new HttpError(400, "Not a Markdown file");
  const abs = path.resolve(root, rel);
  let real: string;
  try {
    real = await fs.realpath(abs);
  } catch {
    throw new HttpError(404, "No such file");
  }
  if (!real.startsWith(root + path.sep)) throw new HttpError(403, "Outside the served folder");
  return real;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function fileApi(root: string): Plugin {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.headers["x-cmked"] !== "1") throw new HttpError(403, "Missing x-cmked header");
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/files" && req.method === "GET") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ root: path.basename(root), files: await listFiles(root) }));
    } else if (url.pathname === "/file" && req.method === "GET") {
      const file = await resolveInRoot(root, url.searchParams.get("path"));
      const text = await fs.readFile(file, "utf8");
      res.setHeader("x-mtime", String((await fs.stat(file)).mtimeMs));
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(text);
    } else if (url.pathname === "/file" && req.method === "PUT") {
      const file = await resolveInRoot(root, url.searchParams.get("path"));
      const base = req.headers["x-base-mtime"];
      if (!base) throw new HttpError(400, "Missing x-base-mtime header");
      if (base !== "*" && String((await fs.stat(file)).mtimeMs) !== base) {
        throw new HttpError(409, "The file changed on disk since it was opened");
      }
      await fs.writeFile(file, await readBody(req), "utf8");
      res.setHeader("x-mtime", String((await fs.stat(file)).mtimeMs));
      res.statusCode = 204;
      res.end();
    } else throw new HttpError(404, "Unknown endpoint");
  }

  return {
    name: "cmked-file-api",
    configureServer(server) {
      server.middlewares.use("/api", (req, res) => {
        handle(req, res).catch((err: unknown) => {
          res.statusCode = err instanceof HttpError ? err.status : 500;
          res.end(err instanceof Error ? err.message : String(err));
        });
      });
    },
  };
}

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: npm start -- <folder with Markdown files>");
  process.exit(1);
}
const root = await fs.realpath(path.resolve(arg));
const server = await createServer({
  configFile: false,
  root: import.meta.dirname,
  server: { host: "127.0.0.1", open: true },
  plugins: [fileApi(root)],
});
await server.listen();
console.log(`Serving Markdown files from ${root}`);
server.printUrls();
