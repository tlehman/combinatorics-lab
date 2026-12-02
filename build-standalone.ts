// Builds one self-contained HTML file: `bun build-standalone.ts [output.html]`
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = process.argv[2] ?? `combinatorics-demo1-${new Date().toISOString().slice(0, 10)}.html`;
const dir = mkdtempSync(join(tmpdir(), "demo1-"));
const result = await Bun.build({ entrypoints: ["./index.html"], outdir: dir, minify: true });
if (!result.success) throw new AggregateError(result.logs, "build failed");

const file = (ext: string) => Bun.file(join(dir, readdirSync(dir).find((f) => f.endsWith(ext))!)).text();
const [html, css, js] = await Promise.all([file(".html"), file(".css"), file(".js")]);

// Function replacers, so `$` in the bundle is not read as a replacement pattern.
const standalone = html
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css.replaceAll("</style", "<\\/style")}</style>`)
  .replace(/<script type="module"[^>]*><\/script>/, "")
  .replace("</body>", () => `<script type="module">${js.replaceAll("</script", "<\\/script")}</script>\n</body>`);

if (/(src|href)="\.\//.test(standalone)) throw new Error("an external file reference is left in the page");
await Bun.write(out, standalone);
console.log(`${out}: ${(standalone.length / 1e6).toFixed(2)} MB`);
