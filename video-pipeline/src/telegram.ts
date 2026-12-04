// deliver: a Telegram bot sends the videos to Silvan's chat (sendVideo, caption with hashtags).
import fs from 'node:fs';
import path from 'node:path';

const api = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;

async function call(token: string, method: string, body: FormData | object): Promise<any> {
  const isForm = body instanceof FormData;
  const r = await fetch(api(token, method), { method: 'POST', body: isForm ? body : JSON.stringify(body), headers: isForm ? undefined : { 'Content-Type': 'application/json' } });
  const j = await r.json().catch(() => ({})) as any;
  if (!r.ok || !j.ok) throw new Error(`Telegram ${method}: ${r.status} ${j.description || ''}`.trim());
  return j.result;
}

/** Telegram captions are at most 1024 characters. */
const cut = (s: string, n = 1024) => (s.length <= n ? s : s.slice(0, n - 1) + '…');

export async function sendVideo(token: string, chatId: string, file: string, caption: string): Promise<void> {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', cut(caption));
  form.append('supports_streaming', 'true');
  form.append('width', '1080'); form.append('height', '1920');
  form.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), path.basename(file));
  await call(token, 'sendVideo', form);
}

export async function sendMessage(token: string, chatId: string, text: string): Promise<void> {
  await call(token, 'sendMessage', { chat_id: chatId, text: cut(text, 4000), disable_web_page_preview: true });
}
