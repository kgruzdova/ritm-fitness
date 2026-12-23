import { fileURLToPath } from 'node:url';

async function requestTelegram(token, method) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json();
    if (!response.ok || data?.ok !== true) throw new Error('Telegram rejected the request');
    return data.result;
  } catch {
    throw new Error('Не удалось получить ответ Telegram. Проверьте токен и доступ к api.telegram.org.');
  }
}

async function getChatId() {
  process.loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)));
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error('Сначала заполните TELEGRAM_BOT_TOKEN в server/.env.');

  const group = process.argv.includes('--group');
  const chatTypes = group ? ['group', 'supergroup'] : ['private'];
  const bot = group ? await requestTelegram(token, 'getMe') : null;
  if (group && !bot?.username) throw new Error('Не удалось определить имя бота.');
  const command = group ? `/start@${bot.username}` : '/start';
  const updates = await requestTelegram(token, 'getUpdates');
  if (!Array.isArray(updates)) throw new Error('Telegram вернул неожиданный список обновлений.');

  const chats = new Set();
  for (const { message } of updates) {
    if (chatTypes.includes(message?.chat?.type) && message.text?.trim().toLowerCase() === command.toLowerCase()) {
      chats.add(message.chat.id);
    }
  }
  if (chats.size === 0) {
    throw new Error(`Отправьте ${command} ${group ? 'в нужной группе' : 'в личном чате'} и повторите команду.`);
  }
  if (chats.size > 1) throw new Error('Бот получил команду из нескольких чатов. Нельзя однозначно выбрать получателя.');
  console.log([...chats][0]);
}

try {
  await getChatId();
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'Файл server/.env не найден.' : error.message);
  process.exitCode = 1;
}
