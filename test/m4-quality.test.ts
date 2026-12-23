import { test } from "node:test";
import assert from "node:assert/strict";
import { quality } from "../src/m4/quality.js";

const sha = "a".repeat(40);
const history = {analyses:[{revision:sha, key:"run+01"}]};
test("exact revision passes with a pinned gate lookup", async () => {
  const urls: URL[] = [];
  const answer = await quality("feature/x",sha,async (url, init) => {
    assert.equal(init.redirect,"error");
    urls.push(url);
    return Response.json(urls.length === 1 ? history : {projectStatus:{status:"OK"}});
  });
  assert.equal(answer.status,"PASS");
  assert.equal(urls[0].searchParams.get("branch"),"feature/x");
  assert.equal(urls[1].searchParams.get("analysisId"),"run+01");
});
test("stale, missing and malformed analysis data cannot pass",async () => {
  for (const value of [history,{},null,{analyses:[]}]) {
    const result = await quality("main","b".repeat(40),async () => Response.json(value));
    assert.equal(result.status,"UNKNOWN");
  }
});
test("failed conditions give feedback",async () => {
  const reply = [history,{projectStatus:{status:"ERROR",conditions:[{status:"ERROR",metricKey:"coverage"}]}}];
  const result = await quality("main",sha,async () => Response.json(reply.shift()));
  assert.equal(result.status,"FAIL");
  assert.deepEqual(result.metrics,["coverage"]);
});
test("errors are sanitized and no result is fabricated", async () => {
  for (const read of [async () => {throw Error("private-fixture");}, async () => new Response("",{status:403}),
      async () => new Response("bad json"), async () => Response.json(history)]) {
    const result = await quality("main",sha,read,"private-fixture");
    assert.equal(result.status,"UNKNOWN");
    assert.ok(!JSON.stringify(result).includes("private-fixture"));
  }
});
