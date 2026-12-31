import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdir, readFile, writeFile, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { ReleaseSource } from "../../../apps/host/src/maintenance/release.ts";
import { webPaths, run } from "../../../apps/host/src/webui/service.ts";
import type { Probes } from "../../../apps/host/src/webui/tailscale.ts";

// The mock is packed and signed as a normal executable, then invoked only by the Host.
function executable(version: string) {
  return `#!/usr/bin/env node
const fs=require("node:fs");
const args=process.argv.slice(2);
const value=key=>args[args.indexOf(key)+1];
const data=value("--data-dir")+"/";
const save=(key,record)=>fs.writeFileSync(data+key,JSON.stringify(record));
const load=(key,otherwise)=>fs.existsSync(data+key)?JSON.parse(fs.readFileSync(data+key)):otherwise;
if(args[0]==="config"){
 save("config.json",{listen:value("--listen"),public_url:value("--public-url")});
}else{
 if(args[0]!=="manage-json")process.exit(1);
 const {op,id,expectedPublicKey,channel,version}=JSON.parse(fs.readFileSync(0));
 const config=load("config.json",{});
 const hosts=load("hosts",[]);
 const current=load("version","${version}");
 const running=fs.existsSync(data+"running");
 const reply=data=>console.log(JSON.stringify({ok:true,data}));
 const fail=error=>console.log(JSON.stringify({ok:false,error}));
 const update=load("updates.json",{phase:"idle"});
 if(op.startsWith("updates_")&&current==="1.0.0")fail("invalid_request");
 else switch(op){
 case "status":{
 if(fs.existsSync(data+"hang"))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5000);
 const stale=running&&fs.existsSync(data+"control.json")&&load("control.json",{}).stale;
 if(stale)save("control.json",{ready:true});
 reply({controlError:!!stale,version:current,publicUrl:config.public_url,listen:config.listen,running,hosts,webPublicKey:"b".repeat(64),bootId:"boot",localHost:{relay:{token:"must stay local"}}});break;}
 case "updates_channel":save("channel",channel);reply({channel});break;
 case "updates_status":reply({version:current,installMode:"service",canSelfUpdate:true,channel:load("channel","stable"),...update});break;
 case "updates_apply":{
 const operationId="update";
 if(fs.existsSync(data+"fail"))save("updates.json",{phase:"failed",error:"start",recovery:"restored",operationId});
 else{save("version",version);save("updates.json",fs.existsSync(data+"check")?{phase:"checking",operationId:null}:{phase:"succeeded",operationId});}
 reply({phase:"installing",operationId});break;}
 case "shutdown":reply({});break;
 case "pair_local_host":{
 const host={publicKey:expectedPublicKey,hostName:"My Host"};
 save("hosts",[host]);reply({host});break;}
 case "invite_create":reply({id:"invite",code:"test",inviteUrl:config.public_url+"/#invite=test",expiresAt:1234});break;
 case "invite_status":reply({status:load("invite","pending")});break;
 case "invite_cancel":save("invite","cancelled");reply({});break;
 case "browsers_list":reply({browsers:load("browsers",[{id:"phone",name:"Phone",createdAt:1,lastUsedAt:2}])});break;
 case "browser_revoke":if(id==="phone"){save("browsers",[]);reply({});}else fail("not_found");break;
 default:fail("invalid_request");
 }
}
`;
}

export async function webFixture(root: string) {
  const paths = webPaths(join(root, "iori-host"), join(root, "home"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  await writeFile(
    join(root, "release-public-key.txt"),
    publicKey.export({ format: "jwk" }).x!,
  );
  const files = new Map<string, Buffer>();
  function signed(key: string, value: unknown) {
    const data = Buffer.from(JSON.stringify(value));
    files.set(key, data);
    files.set(key + ".sig", sign(null, data, privateKey));
    return createHash("sha256").update(data).digest("hex");
  }
  const asset =
    process.platform === "darwin"
      ? "iori-web-macos-arm64.tar.gz"
      : "iori-web-linux-x64.tar.gz";
  for (const version of ["1.0.0", "2.0.0", "3.0.0"]) {
    await writeFile(join(root, "iori-web"), executable(version), {
      mode: 0o755,
    });
    await run("/usr/bin/tar", [
      "-czf",
      join(root, asset),
      "-C",
      root,
      "iori-web",
    ]);
    const bytes = await readFile(join(root, asset));
    files.set(version + asset, bytes);
    const manifestSha256 = signed(version + "release.json", {
      version,
      terminalDaemonProtocol: 1,
      assets: [
        {
          name: asset,
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
      ],
    });
    if (version === "1.0.0")
      signed("channels.json", {
        schemaVersion: 1,
        generation: 1,
        publishedAt: "2026-01-01T00:00:00Z",
        stable: { version, manifestSha256 },
      });
  }
  class FixtureSource extends ReleaseSource {
    override async get(version: string | undefined, name: string) {
      const data = files.get((version ?? "") + name);
      if (!data) throw new Error("missing release");
      return new Response(new Uint8Array(data));
    }
  }
  const running = join(paths.data, "running");
  const options = {
    paths,
    source: new FixtureSource(root),
    probes: async (): Promise<Probes> => ({}),
    service: {
      async prepare() {
        await mkdir(paths.data, { recursive: true });
      },
      async start() {
        await writeFile(running, "1");
      },
      async stop() {
        await rm(running, { force: true });
      },
      active: () =>
        access(running).then(
          () => true,
          () => false,
        ),
      linger: async () => ({ linger: "enabled" as const }),
    },
  };
  return { files, asset, options };
}
