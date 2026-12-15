// Patches yt-cast-receiver 2.1.0 for YouTube's screen id secret (December 2026).
//
// Since mid-December 2026 YouTube's Lounge API answers every /bc/bind request of a screen
// without a secret with 403 "Invalid or missing screen id secret" -> the cast receiver can no
// longer start. YouTube's own TV client gets the secret with
//   GET /api/lounge/pairing/generate_screen_id?enable_screen_id_secret_generation=true
//   -> {"screenId": "...", "screenIdSecret": "..."}
// and sends screenIdSecret=<secret>&enforce_screen_id_secret_validation=true with every bind
// request and with get_pairing_code. Details: patrickkfkan/yt-cast-receiver issue #11.
//
// The patch is applied after `npm install` (Dockerfile). Every step checks its anchor and the
// script fails loudly if the library changed, so a new version can never ship half-patched.
// Running it twice is fine (already patched files are skipped).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARK = '/* sonospulse: screen id secret */';
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.join(process.argv[2] || path.join(here, '..', 'node_modules'), 'yt-cast-receiver', 'dist', 'lib', 'app');

const S = '__classPrivateFieldGet(this, _Session_screen, "f")';
const B = '__classPrivateFieldGet(this, _Session_bindParams, "f")';

const patches = {
  'Session.js': [
    // 1. a new screen id comes with its secret
    [
      'response = await fetch(url);',
      `response = await fetch(\`\${url}?enable_screen_id_secret_generation=true\`); ${MARK}`,
    ],
    [
      'const screenId = await response.text();',
      `const raw = (await response.text()).trim(); ${MARK}
        let screenId = raw;
        let screenIdSecret;
        try {
            const json = JSON.parse(raw);
            if (json?.screenId) {
                screenId = json.screenId;
                screenIdSecret = json.screenIdSecret;
            }
        }
        catch { /* old plain-text answer */ }
        ${S}.secret = screenIdSecret;
        ${B}.screenIdSecret = screenIdSecret;`,
    ],
    // 2. a stored screen id is only reused together with its secret (old ids have none)
    [
      'if (storedMdxContext?.screenId) {',
      `if (storedMdxContext?.screenId && storedMdxContext?.screenIdSecret) { ${MARK}
                ${S}.secret = storedMdxContext.screenIdSecret;
                ${B}.screenIdSecret = storedMdxContext.screenIdSecret;`,
    ],
    // 3. ... and is saved together with it
    [
      `screenId: ${S}.id\n    };`,
      `screenId: ${S}.id,\n        screenIdSecret: ${S}.secret ${MARK}\n    };`,
    ],
  ],
  'BindParams.js': [
    // 4. every bind request (initSession, rpc, sendMessage) carries the secret
    [
      'loungeIdToken: this.loungeIdToken,',
      `loungeIdToken: this.loungeIdToken,
            ...(this.screenIdSecret ? { screenIdSecret: this.screenIdSecret, enforce_screen_id_secret_validation: 'true' } : {}), ${MARK}`,
    ],
  ],
  'PairingCodeRequestService.js': [
    // 5. so does the TV-code request
    [
      "'device_id': __classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, \"f\").id\n    });",
      `'device_id': __classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, "f").id,
        ...(__classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, "f").screenIdSecret ? { ${MARK}
            'screenIdSecret': __classPrivateFieldGet(this, _PairingCodeRequestService_bindParams, "f").screenIdSecret,
            'enforce_screen_id_secret_validation': 'true'
        } : {})
    });`,
    ],
  ],
};

let changed = 0;
for (const [file, steps] of Object.entries(patches)) {
  const p = path.join(lib, file);
  let src = fs.readFileSync(p, 'utf8');
  if (src.includes(MARK)) {
    console.log(`yt-cast-receiver: ${file} already patched`);
    continue;
  }
  for (const [anchor, replacement] of steps) {
    const at = src.indexOf(anchor);
    if (at < 0 || src.indexOf(anchor, at + 1) >= 0) {
      console.error(`yt-cast-receiver patch: anchor not found exactly once in ${file}:\n  ${anchor.split('\n')[0]}`);
      process.exit(1);
    }
    src = src.slice(0, at) + replacement + src.slice(at + anchor.length);
  }
  fs.writeFileSync(p, src);
  changed += 1;
  console.log(`yt-cast-receiver: ${file} patched (screen id secret)`);
}
console.log(`yt-cast-receiver: ${changed} file(s) patched`);
