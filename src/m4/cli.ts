import { quality } from "./quality.js";
const [, , branch = "", revision = ""] = process.argv;
const verdict = await quality(branch, revision, fetch, process.env.SONAR_TOKEN);
console.log(JSON.stringify(verdict, null, 2));
process.exitCode = { PASS: 0, FAIL: 1, UNKNOWN: 2 }[verdict.status];
