import { z } from 'zod';

const channels = ['email', 'phone', 'telegram'];
const requiredText = (label, max) => z.string({ error: `Укажите ${label}.` })
  .trim().min(1, `Укажите ${label}.`).max(max, `Не более ${max} символов.`);

export const applicationSchema = z.object({
  age: z.number({ error: 'Укажите возраст целым числом от 4 до 12 лет.' })
    .int('Укажите возраст целым числом.').min(4, 'Возраст должен быть от 4 до 12 лет.')
    .max(12, 'Возраст должен быть от 4 до 12 лет.'),
  area: requiredText('район или школу', 150),
  convenientTime: requiredText('удобное время', 150),
  contactMethod: z.enum(channels, { error: 'Выберите способ связи.' }),
  contact: requiredText('контакт для связи', 200),
}).strict().superRefine(({ contactMethod, contact }, ctx) => {
  let valid = true;
  let message;
  if (contactMethod === 'email') {
    valid = z.email().safeParse(contact).success;
    message = 'Укажите корректный адрес электронной почты.';
  } else if (contactMethod === 'phone') {
    const digits = contact.replace(/\D/g, '');
    valid = /^\+?[\d ()-]+$/.test(contact) && digits.length >= 7 && digits.length <= 15;
    message = 'Укажите телефон из 7–15 цифр.';
  } else if (contactMethod === 'telegram') {
    valid = /^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(contact);
    message = 'Укажите имя пользователя Telegram в формате @username.';
  }
  if (!valid && contact) ctx.addIssue({ code: 'custom', path: ['contact'], message });
});

export function fieldErrors(error) {
  const errors = {};
  for (const issue of error.issues) {
    const key = issue.path[0] ?? '_form';
    if (!Object.hasOwn(errors, key)) errors[key] = issue.path.length ? issue.message : 'Проверьте состав и формат заявки.';
  }
  return errors;
}
