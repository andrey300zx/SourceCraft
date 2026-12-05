// Сессия создаётся и удаляется Better Auth: браузер автоматически получает cookie.
// Не сохраняем токен, пароль или роль в localStorage/sessionStorage.
const loginForm = document.querySelector('#login-form');

if (loginForm) {
  const error = document.querySelector('#login-error');
  const button = document.querySelector('#login-submit');
  const emailField = document.querySelector('#login-email');
  const passwordField = document.querySelector('#login-password');

  function showError(message, focus = error) {
    error.textContent = message;
    error.hidden = false;
    focus.focus();
  }

  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    error.hidden = true;
    if (!emailField.value.trim() || !emailField.validity.valid) {
      return showError('Укажите корректную электронную почту.', emailField);
    }
    if (!passwordField.value) return showError('Введите пароль.', passwordField);

    button.disabled = true;
    button.textContent = 'Входим…';
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailField.value.trim(), password: passwordField.value }),
      });
      if (!response.ok) {
        if (response.status === 429) showError('Слишком много попыток входа. Попробуйте позже.');
        else if (response.status >= 500) showError('Не удалось войти. Попробуйте ещё раз.');
        else showError('Неверная электронная почта или пароль.');
        return;
      }
      const result = await response.json();
      passwordField.value = '';
      // Допускаются только два внутренних адреса; параметр next не является произвольным URL.
      const params = new URLSearchParams(location.search);
      const next = params.get('next');
      const page = params.get('page') ?? '';
      const number = Number(page);
      const validPage = Number.isSafeInteger(number) && number > 0 && String(number) === page;
      // Сохраняем page только для явно разрешённого намерения вернуться к списку.
      // Фильтрация владельца и ограничение последней страницей остаются на сервере.
      if (next === 'applications') {
        location.assign('/applications' + (validPage ? '?page=' + page : ''));
      } else {
        location.assign(result.user?.role === 'staff' ? '/applications' : '/#application');
      }
    } catch {
      showError('Не удалось связаться с сервером. Попробуйте ещё раз.');
    } finally {
      button.disabled = false;
      button.textContent = 'Войти →';
    }
  });
}

for (const button of document.querySelectorAll('[data-signout]')) {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch('/api/auth/sign-out', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) throw new Error('sign-out failed');
      location.assign('/');
    } catch {
      button.textContent = 'Не удалось выйти. Повторить';
      button.disabled = false;
    }
  });
}

// Если пользователь вернулся с помощью Back после выхода, перепроверяем защищённую страницу.
addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
