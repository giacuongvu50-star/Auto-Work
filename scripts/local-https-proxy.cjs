// Local desktop integration only. No system trust installation and no TLS verification bypass.
const https = require("node:https");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.GRAVITY_LOCAL_TLS_DIR;
if (!dir) throw new Error("GRAVITY_LOCAL_TLS_DIR is required");
const server = https.createServer({
  key: fs.readFileSync(path.join(dir, "server.key")),
  cert: fs.readFileSync(path.join(dir, "server.pem")),
  minVersion: "TLSv1.2",
}, (req, res) => {
  const upstream = http.request({
    hostname: "127.0.0.1", port: 3000, path: req.url, method: req.method,
    headers: { ...req.headers, host: "127.0.0.1:3443", "x-forwarded-host": "127.0.0.1:3443",
      "x-forwarded-proto": "https", "x-forwarded-for": req.socket.remoteAddress },
  }, response => {
    res.writeHead(response.statusCode || 502, response.headers);
    response.pipe(res);
    response.on("error", () => res.destroy());
  });
  upstream.setTimeout(150_000, () => upstream.destroy(new Error("upstream timeout")));
  upstream.on("error", () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("本地后台未启动，请启动 localhost:3000 后重试。");
  });
  req.on("aborted", () => upstream.destroy());
  res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
});
server.requestTimeout = 150_000;
server.on("error", error => { console.error(error.message); process.exit(1); });
server.listen(3443, "127.0.0.1", () => console.log("Gravity local HTTPS ready: https://127.0.0.1:3443"));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
