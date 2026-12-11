import { TEXTS } from "./bot-texts.js";

const languages = {"🇷🇺 Русский":"ru","🇬🇧 English":"en","🇪🇸 Español":"es","🇦🇲 Հայերեն":"hy","Русский":"ru","English":"en","Español":"es","Հայերեն":"hy"};
const appUrl = "https://snowy-union-1f23.b-lvl-lxl-am-a7b.workers.dev/";
export function authorized(request, env) {
  const a = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  const b = env.TELEGRAM_WEBHOOK_SECRET || "";
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff === 0;
}
export async function telegramWebhook(request, env, api) {
  if (request.method !== "POST") return new Response("Method not allowed",{status:405});
  if (!authorized(request,env)) return new Response("Unauthorized",{status:401});
  try {
    const update = await request.json();
    const m = update.message;
    if (!m || m.chat?.type !== "private" || !Number.isSafeInteger(m.from?.id) || m.chat.id !== m.from.id || typeof m.text !== "string") return new Response("OK");
    const id = String(m.from.id), input = m.text.trim();
    const admin = !!env.ADMIN_TELEGRAM_ID && id === String(env.ADMIN_TELEGRAM_ID);
    const call = async (path, body) => {
      const response = await api(new Request(new URL("/internal/"+path,request.url),{
        method: body === undefined ? "GET":"POST",
        headers: {"X-Bot-Api-Key":env.BOT_API_SECRET,"Content-Type":"application/json"},
        ...(body === undefined ? {} : {body:JSON.stringify(body)})
      }));
      const data = await response.json();
      if (!response.ok) { const error = new Error(data.error || "API error"); error.status = response.status; throw error; }
      return data;
    };
    const send = async (text, markup, chat=id) => {
      const response = await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({chat_id:chat,text,...(markup?{reply_markup:markup}:{})})
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error("Telegram delivery failed");
    };
    const {user} = await call("users/upsert",{telegram_id:id,first_name:m.from.first_name || "Telegram",username:m.from.username,is_admin:admin});
    const t = TEXTS[user.language_code] || TEXTS.ru;
    const keyboard = (rows) => ({keyboard:rows.map(row=>row.map(text=>({text}))),resize_keyboard:true});
    const menu = (texts, status) => keyboard([[texts.open_app],...(status==="not_participating"?[[texts.participate]]:[]),[texts.status,texts.rules],[texts.language_selection]]);
    const languageMenu = keyboard([...Object.keys(languages).slice(0,4).map(x=>[x]),[t.back]]);
    const matches = key => Object.values(TEXTS).some(x=>x[key]===input);
    if (input === "/myid") await send("Telegram ID: "+id);
    else if (input === "/start") await send(t.test_notice+"\n\n"+t.menu,user.language_code?menu(t,user.participation_status):languageMenu);
    else if (Object.hasOwn(languages,input)) {
      const lang=languages[input]; await call("users/update",{telegram_id:id,field:"language_code",value:lang});
      await send(TEXTS[lang].language_selected,menu(TEXTS[lang],user.participation_status));
    } else if (matches("open_app")) await send(t.open_app,{inline_keyboard:[[{text:t.open_app,web_app:{url:appUrl}}]]});
    else if (matches("language_selection")) await send(t.language_selection,languageMenu);
    else if (matches("rules")) await send(t.rules_text);
    else if (matches("status")) await send(t.name+": "+user.first_name+"\n"+t.participation_status+": "+(user.participation_status==="waiting_draw"?t.status_waiting_draw:user.participation_status==="declined_for_karma"?t.status_declined:t.not_participating)+"\n"+t.winning_chance+": "+(user.winning_chance*100).toFixed(2)+"%");
    else if (matches("participate")) await send(t.choose_participation,keyboard([[t.join_draw],[t.decline_prize],[t.back]]));
    else if (matches("join_draw") || matches("decline_prize")) {
      const join=matches("join_draw");
      try {
        const result=await call("participation",{telegram_id:id,action:join?"join":"decline"});
        await send(join?t.waiting_draw.replace("{draw_datetime}",result.draw_datetime):t.decline_complete,menu(t,result.status));
      } catch (error) { if (error.status >= 400 && error.status < 500) await send(error.message,menu(t,user.participation_status)); else throw error; }
    } else if (input === "/admin" || /^\/(date|limit|draw|users|settings)(?:\s|$)/.test(input)) {
      if (!admin) await send("Нет доступа.");
      else if (input === "/admin") await send("Админ-панель\n/settings — настройки\n/users — участники\n/date YYYY-MM-DDTHH:mm:ss+04:00 — дата\n/limit N — лимит\n/draw — розыгрыш");
      else if (input === "/settings") await send(JSON.stringify({...(await call("draw/settings")).settings,waiting:(await call("draw/waiting-count")).count},null,2));
      else if (input === "/users") {
        const {users}=await call("users/list");
        await send("Всего: "+users.length);
        for (let i=0;i<users.length;i+=20) await send(users.slice(i,i+20).map(u=>u.telegram_id+" | "+u.first_name+" | "+u.participation_status).join("\n").slice(0,4000));
      } else if (input.startsWith("/date ")) {
        const value=input.slice(6).trim();
        if (!Number.isFinite(Date.parse(value)) || !/(Z|[+-]\d\d:\d\d)$/.test(value)) await send("Укажите ISO дату с часовым поясом.");
        else {await call("draw/settings",{field:"draw_datetime",value});await send("Дата сохранена.");}
      } else if (input.startsWith("/limit ")) {
        const value=Number(input.slice(7));
        if (!Number.isSafeInteger(value)||value<1) await send("Введите положительное целое число.");
        else {await call("draw/settings",{field:"participant_limit",value});await send("Лимит сохранён.");}
      } else if (input === "/draw") {
        try {
        const {settings}=await call("draw/settings");
        if(settings.status==="not_started") await call("draw/start",{});
        const result=await call("draw/run",{});
        await deliverNotifications(env);
        await send("Результат: "+result.winner_telegram_id);
        } catch (error) { if (error.status >= 400 && error.status < 500) await send(error.message); else throw error; }
      } else await send("Используйте /admin.");
    } else await send(t.menu,menu(t,user.participation_status));
    return new Response("OK");
  } catch {
    console.error("Telegram webhook processing failed");
    return new Response("Retry",{status:503});
  }
}

export async function deliverNotifications(env) {
  const now = Date.now();
  const {results} = await env.DB.prepare("SELECT * FROM draw_notifications WHERE delivered_at IS NULL AND lease_until <= ? ORDER BY round_id LIMIT 30").bind(now).all();
  for (const p of results) {
    const lease = Date.now()+120000;
    const claim = await env.DB.prepare("UPDATE draw_notifications SET lease_until=? WHERE round_id=? AND telegram_id=? AND delivered_at IS NULL AND lease_until<=?").bind(lease,p.round_id,p.telegram_id,Date.now()).run();
    if (claim.meta.changes !== 1) continue;
    try {
      const t=TEXTS[p.language_code]||TEXTS.ru;
      const response=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:p.telegram_id,text:t[p.kind]||t.draw_finished}),signal:AbortSignal.timeout(10000)});
      const result=await response.json();
      if ((!response.ok || !result.ok) && result.error_code!==403) continue;
      await env.DB.prepare("UPDATE draw_notifications SET delivered_at=CURRENT_TIMESTAMP WHERE round_id=? AND telegram_id=? AND lease_until=?").bind(p.round_id,p.telegram_id,lease).run();
    } catch { console.error("Notification delivery will retry"); }
  }
}
