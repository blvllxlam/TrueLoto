import test from "node:test";
import assert from "node:assert/strict";
import {telegramWebhook} from "./src/telegram.js";
const env={TELEGRAM_WEBHOOK_SECRET:"test-secret"};
const request=(secret,body={},method="POST")=>new Request("https://example.com/telegram/webhook",{method,headers:{"X-Telegram-Bot-Api-Secret-Token":secret},...(method==="POST"?{body:JSON.stringify(body)}:{})});
const fail=()=>{throw new Error("Unexpected API call")};
test("reject missing and incorrect secret",async()=>{
 for(const secret of ["","wrong","test-secrex"]) assert.equal((await telegramWebhook(request(secret),env,fail)).status,401);
});
test("fail closed without configured secret",async()=>assert.equal((await telegramWebhook(request(""),{},fail)).status,401));
test("reject GET",async()=>assert.equal((await telegramWebhook(request("test-secret",{},"GET"),env,fail)).status,405));
test("ignore group and mismatched chat",async()=>{
 for(const chat of [{id:1,type:"group"},{id:2,type:"private"}]) assert.equal((await telegramWebhook(request("test-secret",{message:{chat,from:{id:1},text:"/draw"}}),env,fail)).status,200);
});
