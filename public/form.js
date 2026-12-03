const form = document.querySelector('#application-form');
const submit = document.querySelector('#submit-button');
const errorBox = document.querySelector('#form-error');
const successBox = document.querySelector('#form-success');
const method = document.querySelector('#contactMethod');
const contact = document.querySelector('#contact');
const myApplicationsLink = document.querySelector('#my-applications-link');
const renewSession = document.querySelector('#renew-session');

const errorElements = {
  age: 'age-error',
  area: 'area-error',
  convenientTime: 'time-error',
  contactMethod: 'method-error',
  contact: 'contact-error',
};

function clearFieldError(name) {
  const element = document.getElementById(errorElements[name]);
  if (!element) return;
  form.elements.namedItem(name).removeAttribute('aria-invalid');
  element.textContent = '';
  element.hidden = true;
}

function clearMessages() {
  for (const name of Object.keys(errorElements)) clearFieldError(name);
  myApplicationsLink.hidden = true;
  renewSession.hidden = true;
  for (const box of [errorBox, successBox]) {
    box.hidden = true;
    box.textContent = '';
  }
}

function showError(message, errors = {}) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  let firstInvalid;
  for (const [name, fieldMessage] of Object.entries(errors)) {
    if (!Object.hasOwn(errorElements, name)) continue;
    const field = form.elements.namedItem(name);
    const element = document.getElementById(errorElements[name]);
    field.setAttribute('aria-invalid', 'true');
    element.textContent = fieldMessage;
    element.hidden = false;
    firstInvalid ??= field;
  }
  (firstInvalid ?? errorBox).focus();
}

function updateContactHint() {
  const hints = {
    email: ['parent@example.com', 'email'],
    phone: ['+7 (000) 000-00-00', 'tel'],
    telegram: ['@username', 'text'],
  };
  const [placeholder, inputMode] = hints[method.value] ?? ['Укажите контакт', 'text'];
  contact.placeholder = placeholder;
  contact.inputMode = inputMode;
}

updateContactHint();
method.addEventListener('change', () => {
  updateContactHint();
  clearFieldError('contact');
});
for (const name of Object.keys(errorElements)) {
  const input = form.elements.namedItem(name);
  input.addEventListener('input', () => clearFieldError(name));
  input.addEventListener('change', () => clearFieldError(name));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  clearMessages();
  submit.disabled = true;
  submit.textContent = 'Отправляем…';
  form.setAttribute('aria-busy', 'true');

  const fields = new FormData(form);
  const age = String(fields.get('age') ?? '').trim();
  const payload = {
    age: age === '' ? null : Number(age),
    area: fields.get('area'),
    convenientTime: fields.get('convenientTime'),
    contactMethod: fields.get('contactMethod'),
    contact: fields.get('contact'),
  };

  try {
    const response = await fetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (response.status !== 201) {
      if (response.status === 401) renewSession.hidden = false;
      showError(result.message ?? 'Не удалось отправить заявку. Попробуйте ещё раз.', result.errors);
      return;
    }
    // Только подтверждённая сервером запись сбрасывает форму.
    form.reset();
    updateContactHint();
    successBox.textContent = result.message;
    successBox.hidden = false;
    myApplicationsLink.hidden = false;
    successBox.focus();
  } catch {
    showError('Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.');
  } finally {
    submit.disabled = false;
    submit.textContent = 'Отправить заявку →';
    form.removeAttribute('aria-busy');
  }
});
