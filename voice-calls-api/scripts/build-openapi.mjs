// Builds api-reference/openapi.json from the backend's own spec, and switches "Try it" on.
//
// The backend generates the document from the routes it enforces, so the schemas never drift from the
// server. This script adds what the docs site needs: the server address, the two key fields, and examples.
//
//   node scripts/build-openapi.mjs                          (backend on localhost:8080)
//   node scripts/build-openapi.mjs --from ./openapi.raw.json
//   node scripts/build-openapi.mjs --local                  (Try it hits localhost; do not commit)
//
// Zero dependencies (Node 18+).

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};

const BASE_PATH = "/api/v1/partner/voice";
const from = arg("from", `http://localhost:8080${BASE_PATH}/openapi.json`);
const host = (process.argv.includes("--local") ? "http://localhost:8080" : arg("host", "https://api-bc.userecord.io")).replace(/\/$/, "");

const load = async (source) => {
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`${source} answered ${res.status}`);
    return res.json();
  }
  return JSON.parse(await readFile(path.resolve(source), "utf8"));
};

const spec = await load(from);

// Pre-filled values in Try it. No phone number on purpose: sending one places a real call.
const EXAMPLES = {
  job_title: "Delivery Executive",
  company: "Acme",
  job_id: "48213",
  location: ["Chennai"],
  questions: [{ text: "Do you have a two wheeler?", preferred_answer: "Yes" }],
  name: "December drivers",
};

// Short sidebar names; the backend's sentence becomes the page's description.
const TITLES = {
  createVoiceCall: "Create a call",
  getVoiceCall: "Get a call",
  createVoiceCampaign: "Start a campaign",
  voiceCallNow: "Call now",
  getVoiceCampaignAnalytics: "Campaign analytics",
  listVoiceLogs: "Logs",
  getVoiceCandidateReport: "Candidate report",
};

// The sample uses record(method, path, body) from the Authentication page, so what is copied is signed.
const sample = (method, route, body) => {
  const args = [`"${method.toUpperCase()}"`, `"${route}"`, body && JSON.stringify(body, null, 2)].filter(Boolean);
  return [{ lang: "javascript", label: "JavaScript (signed)", source: `// record() is on the Authentication page\nawait record(${args.join(", ")});` }];
};
const CANDIDATES = [{ name: "<name>", phone_number: "<10 digit number>" }];

for (const [route, methods] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    const title = TITLES[op.operationId];
    if (title) {
      op.description = `${op.summary}.\n\n${op.description ?? ""}`;
      op.summary = title;
    } else console.warn(`no title for ${op.operationId}`);

    const idem = op.parameters?.find((p) => p.name === "Idempotency-Key");
    if (idem) {
      idem.required = false;
      idem.description = "Required from your own code. Leave empty in Try it: a new one is made for every call.";
    }
    const props = op.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
    for (const [key, schema] of Object.entries(props)) if (key in EXAMPLES) schema.example = EXAMPLES[key];
    if (props.candidates) props.candidates.description = `${props.candidates.description ?? "The people to call"}. **These are real phone calls.**`;

    const body = op.requestBody && Object.fromEntries((op.requestBody.content["application/json"].schema.required ?? []).map((key) => [key, key === "candidates" ? CANDIDATES : EXAMPLES[key]]));
    op["x-codeSamples"] = sample(method, route, body);

    op.security = [{ ApiKey: [], SecretKey: [] }];
    // The site shows no playground by default (docs.json); switch it on for this API's endpoints only.
    op["x-mint"] = { metadata: { playground: "interactive" } };
  }
}

// Try it: the reader gives only the key id and the secret. blue-collar-api/playground-signing.js (loaded on
// every docs page) signs the request in the browser and removes x-secret-key before it is sent.
spec.components = {
  ...spec.components,
  securitySchemes: {
    ApiKey: { type: "apiKey", in: "header", name: "x-api-key", description: "Your key id, `VFN_TEST_…` or `VFN_LIVE_…`." },
    SecretKey: {
      type: "apiKey",
      in: "header",
      name: "x-secret-key",
      description:
        "Your secret, `VFN_SK_…`. **Not a real header, and never sent to the API.** Try it uses it to sign your request in your browser. " +
        "In your own code send `x-api-key`, `x-timestamp` and `x-signature` (see Authentication).",
    },
  },
};
spec.servers = [{ url: `${host}${BASE_PATH}`, description: "Voice Calls API" }];

await writeFile(path.join(root, "api-reference/openapi.json"), `${JSON.stringify(spec, null, 2)}\n`);
console.log(`Wrote api-reference/openapi.json (${Object.values(spec.paths).reduce((n, m) => n + Object.keys(m).length, 0)} operations)`);
