import {runAgent} from "@future-agi/omega-core";
import {execFileSync} from "node:child_process";
import {appendFileSync, mkdirSync, readFileSync, existsSync} from "node:fs";
import {createHash} from "node:crypto";

// Local deterministic policies. Omega dispatches the tools. No model network calls.
async function agent(name, action, task, execute) {
  let result, called = false;
  const model = {id:"local-policy", supports:["text"], async generate() {
    if (called) return {content:JSON.stringify(result)};
    called = true;
    return {content:"", toolCalls:[{id:action+task.seed, name:action, arguments:task}]};
  }};
  const tool = {name:action, description:action, inputSchema:{type:"object"},
    execute:async input => {result=execute(input);return result;}};
  const output=await runAgent({name, instructions:action, model:model.id, tools:[tool]},
    JSON.stringify(task), {providers:[model]});
  if (!result || output.status==="failed") throw Error(name+" failed: "+output.status);
  return result;
}

const smoke=process.argv.includes("--smoke");
const dir=".testgarden/"+(smoke?"probe-smoke":"probes");
mkdirSync(dir,{recursive:true});
const file=dir+"/run.jsonl";
const fingerprint=createHash("sha256");
for (const path of ["crew.mjs","probe.py","target/semverlite/version.py","target/semverlite/constraints.py"])
  fingerprint.update(readFileSync(path));
const inputs=fingerprint.digest("hex");
const rows=existsSync(file)?readFileSync(file,"utf8").trim().split("\n").map(JSON.parse):[];
if(rows.length && rows[0].inputs!==inputs) throw Error("Archive previous campaign before changing inputs");
function log(event, fields) {
  const row={time:new Date().toISOString(),event,...fields};
  appendFileSync(file,JSON.stringify(row)+"\n",{flush:true});
  if(smoke || event!=="plan" && event!=="verified") console.log(row);
}
const ops=["^","~","<",">","=",">=","<="];
const history=rows.filter(r=>r.event==="verified");
let seed=history.length;
const start=rows.length?Date.parse(rows[0].time):Date.now();
if(rows.at(-1)?.event==="complete") process.exit(0);
log(rows.length?"resume":"start",{inputs,seed,node:process.version,policy:"deterministic"});
let last=history.at(-1);
let activeMs=last?.activeMs??0;
do {
  const began=performance.now();
  const task=await agent("Scout","select_boundary",{seed,prior:last?.mismatches??0}, x=>({
    seed:x.seed,operator:x.prior && x.seed%2 ? last.operator : ops[x.seed%ops.length],
    cases:smoke?100:100000
  }));
  log("plan",task);
  const result=await agent("Verifier","compare_ranges",task, x=>JSON.parse(execFileSync(
    process.env.PYTHON || "python",["probe.py",String(x.seed),x.operator,String(x.cases)],
    {timeout:180000,encoding:"utf8"})));
  if(result.seed!==seed || result.operator!==task.operator || result.cases!==task.cases)
    throw Error("Handoff mismatch");
  activeMs+=Math.round(performance.now()-began);
  log("verified",{...result,activeMs});
  last=result;
  seed++;
} while(smoke ? seed<7 : activeMs<21660000);
log("complete",{batches:seed,activeMs,elapsedSeconds:(Date.now()-start)/1000});

