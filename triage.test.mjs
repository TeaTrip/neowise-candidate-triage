import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";

let server;
let endpoint;

before(async () => {
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stdout = createInterface({ input: server.stdout });
  try {
    const [address] = await once(stdout, "line", { signal: AbortSignal.timeout(5000) });
    endpoint = new URL("/api/triage", address);
  } finally {
    stdout.close();
  }
});

after(async () => {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
});

async function post(body) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(3000),
  });
  return { status: response.status, body: await response.json() };
}

test("rejects malformed, missing, non-string and blank input", async () => {
  const invalidBodies = ["", "{", ...[null, {}, { text: 42 }, { text: "" }, { text: " \t\n " }].map(
    (input) => JSON.stringify(input),
  )];
  for (const body of invalidBodies) {
    assert.deepEqual(await post(body), {
      status: 400,
      body: { status: "invalid_input" },
    }, body);
  }
});

test("returns a valid topic and draft for each supported topic", async () => {
  const cases = [
    ["Когда доставка?", "delivery"],
    ["Какова стоимость?", "pricing"],
    ["Могу уточнить детали?", "other"],
  ];
  for (const [text, topic] of cases) {
    const response = await post(JSON.stringify({ text }));
    assert.deepEqual(response, {
      status: 200,
      body: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
    });
  }
});

for (const marker of ["timeout", "error", "bad-json", "bad-topic", "empty-draft"]) {
  test(`returns manual review for [${marker}]`, async () => {
    const start = performance.now();
    const response = await post(JSON.stringify({ text: `Проверка [${marker}]` }));
    assert.deepEqual(response, {
      status: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    if (marker === "timeout") {
      const elapsed = performance.now() - start;
      assert.ok(elapsed < 1000, `Expected a timeout before the mock's 1200 ms delay, got ${elapsed} ms`);
    }
  });
}
