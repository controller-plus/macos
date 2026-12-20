import test from "node:test";
import assert from "node:assert/strict";
import { cameraLink } from "../runtime/camera-link.mjs";

const direct="http://192.168.1.3:4317/join#v=1&room=ABCDE&token=example-local-invitation-only&path=%2Fws";
const online=direct+"&relay=ZXYABC%7Eexample-relay-invitation-only&tlsPort=4318";
const status={code:"AR72BC",registered:true};

test("keep local-only and pending sessions direct",()=>{
  assert.equal(cameraLink(direct, status), direct);
  assert.equal(cameraLink(online, {...status,registered:false}),online);
  assert.equal(cameraLink(online, null), online);
  assert.equal(cameraLink(undefined,status,true), undefined);
});

test("a camera can open the app with the same local and relay choices",()=>{
  const camera=new URL(cameraLink(online,status));
  assert.equal(camera.origin+camera.pathname,"https://controller.plus/j");
  assert.equal(camera.search,"");
  const fields=new URLSearchParams(camera.hash.slice(1));
  for(const [key,value] of new URLSearchParams(new URL(online).hash.slice(1))) assert.equal(fields.get(key),value);
  assert.equal(fields.get("code"),status.code);
  assert.equal(fields.get("local"),"192.168.1.3:4317");
});

test("away codes use game links and leave other domains alone",()=>{
  const remote="https://controller.plus/#v=1&room=ABCDE&token=example-hosted-invitation&path=%2Frelay%2Fws";
  const link=new URL(cameraLink(remote,status,true));
  assert.equal(link.pathname,"/g");
  assert.equal(new URLSearchParams(link.hash.slice(1)).get("path"),"/relay/ws");
  const developer=remote.replace("controller.plus","games.example");
  assert.equal(cameraLink(developer,status,true),developer);
});
