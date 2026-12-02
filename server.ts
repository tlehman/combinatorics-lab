import index from "./index.html";

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3210),
  routes: { "/": index },
  development: false,
});

console.log(`Counting applet running at ${server.url}`);
