// Run: node worker/test/unit.mjs
import { startLink, claimCode, linkStatus, randomCode, CODE_ALPHABET } from "../src/logic.js";
import { webcrypto } from "crypto";
const m = new Map(); const store = { get: async k => m.get(k), put: async (k,v)=>{m.set(k,v)}, delete: async k=>{m.delete(k)} };
const rb = n => webcrypto.getRandomValues(new Uint8Array(n));
let t = 1_000_000, f = 0; const ok=(c,s)=>{console.log((c?"PASS ":"FAIL ")+s); if(!c) f++;};
const a = await startLink(store, "player-xxxx-0001", "A", t, rb);
const r = await claimCode(store, a.code, "9", "x", t + 5*60*1000 + 1); ok(!r.ok && r.reason==="expired", "code expires after 5 minutes");
const r2 = await claimCode(store, a.code, "9", "x", t + 1); ok(!r2.ok, "expired code also gone after the try");
const b1 = await startLink(store, "player-xxxx-0002", "B", t, rb); const b2 = await startLink(store, "player-xxxx-0002", "B", t + 20000, rb);
ok(b1.code !== b2.code, "new code after 10s"); ok(!(await claimCode(store, b1.code, "8","y", t+21000)).ok, "older code stops working"); ok((await claimCode(store, b2.code, "8","y", t+21000)).ok, "newest code works");
// distribution sanity
const counts = {}; for (let i=0;i<32000;i++) for (const ch of randomCode(rb)) counts[ch]=(counts[ch]||0)+1;
const vals = Object.values(counts); ok(Object.keys(counts).length===CODE_ALPHABET.length && Math.min(...vals)>5600 && Math.max(...vals)<6400, "codes use all 32 letters evenly");
console.log(f?f+" FAILED":"ALL PASSED");
