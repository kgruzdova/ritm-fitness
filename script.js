(() => {
  'use strict';

  const menuButton = document.querySelector('.menu-toggle');
  const menuPanel = document.querySelector('.nav-panel');
  const mobileQuery = window.matchMedia('(max-width: 700px)');
  const header = document.querySelector('.header');

  function updateHeaderOffset() {
    document.documentElement.style.setProperty('--header-height', `${Math.ceil(header.getBoundingClientRect().height)}px`);
  }

  new ResizeObserver(updateHeaderOffset).observe(header);
  updateHeaderOffset();

  function setMenu(open, returnFocus = false) {
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    menuPanel.classList.toggle('is-open', open);
    menuPanel.inert = mobileQuery.matches && !open;
    if (returnFocus) menuButton.focus();
  }

  menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
  document.querySelectorAll('a[href^="#"]').forEach(link => link.addEventListener('click', async event => {
    if (!mobileQuery.matches || menuButton.getAttribute('aria-expanded') !== 'true') return;
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    event.preventDefault();
    setMenu(false);
    await Promise.allSettled(menuPanel.getAnimations().map(animation => animation.finished));
    updateHeaderOffset();
    window.location.hash = link.hash;
    target.scrollIntoView({ block: 'start' });
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('.header') && menuButton.getAttribute('aria-expanded') === 'true') setMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') setMenu(false, true);
  });
  mobileQuery.addEventListener('change', () => setMenu(false));
  setMenu(false);

  const form = document.querySelector('.signup-form');
  const format = form.elements.format;
  const status = document.querySelector('.form-status');
  const fields = ['name', 'phone', 'format', 'email', 'contact-method', 'consent'];
  const emailField = document.querySelector('.email-field');
  const emailInput = form.elements.email;

  function syncContactMethod() {
    const usesEmail = form.elements['contact-method'].value === 'email';
    emailField.hidden = !usesEmail;
    emailInput.disabled = !usesEmail;
    emailInput.required = usesEmail;
    setError('email', '');
    setError('contact-method', '');
    status.textContent = '';
  }

  form.querySelectorAll('[name="contact-method"]').forEach(input => input.addEventListener('change', syncContactMethod));
  form.addEventListener('reset', () => queueMicrotask(() => {
    syncContactMethod();
    clearSession();
  }));
  syncContactMethod();

  function setError(id, message) {
    const input = document.getElementById(id);
    document.getElementById(`${id}-error`).textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  fields.forEach(id => {
    if (id === 'contact-method') return;
    const field = document.getElementById(id);
    field.addEventListener(id === 'consent' || id === 'format' ? 'change' : 'input', () => {
      setError(id, '');
      status.textContent = '';
    });
  });

  const selection = form.querySelector('.signup-selection');
  const selectionText = selection.querySelector('p');
  let selectedSessionDay;

  function clearSession() {
    selectedSessionDay = undefined;
    selection.hidden = true;
    selectionText.textContent = '';
  }

  function chooseFormat(value) {
    format.value = value;
    setError('format', '');
    status.textContent = '';
    clearSession();
  }

  format.addEventListener('change', clearSession);
  selection.querySelector('button').addEventListener('click', () => {
    clearSession();
    status.textContent = '';
    format.focus({ preventScroll: true });
  });
  document.querySelectorAll('[data-format]').forEach(link => {
    link.addEventListener('click', () => chooseFormat(link.dataset.format));
  });

  const schedule = document.getElementById('schedule');
  const dayFilter = document.getElementById('schedule-day');
  const typeFilter = document.getElementById('schedule-type');
  const sessions = [...schedule.querySelectorAll('.schedule-list > li')];
  const scheduleReset = schedule.querySelector('.schedule-reset');
  const scheduleEmpty = schedule.querySelector('.schedule-empty');

  function filterSchedule() {
    for (const session of sessions) {
      session.hidden = Boolean(
        (dayFilter.value && session.dataset.day !== dayFilter.value) ||
        (typeFilter.value && session.dataset.type !== typeFilter.value)
      );
    }
    scheduleEmpty.hidden = sessions.some(session => !session.hidden);
    scheduleReset.hidden = !dayFilter.value && !typeFilter.value;
  }

  dayFilter.addEventListener('change', filterSchedule);
  typeFilter.addEventListener('change', filterSchedule);
  scheduleReset.addEventListener('click', () => {
    dayFilter.value = '';
    typeFilter.value = '';
    filterSchedule();
    dayFilter.focus();
  });
  filterSchedule();

  for (const session of sessions) {
    session.querySelector('a').addEventListener('click', () => {
      const day = session.querySelector('.schedule-day').textContent;
      const name = session.querySelector('strong').textContent;
      const time = session.querySelector('time').textContent;
      chooseFormat('group');
      selectedSessionDay = session.dataset.day;
      selection.hidden = false;
      selectionText.textContent = `${name} · ${day}, ${time}`;
    });
  }

  const quiz = document.querySelector('.quiz-form');
  const quizResult = document.querySelector('.quiz-result');
  const quizLink = quizResult.querySelector('a');
  let recommendedFormat = '';

  const recommendations = {
    consultation: 'На консультации можно обсудить цель и подобрать подходящий формат.',
    beginner: 'Вводный курс поможет освоить базовые движения и познакомиться с оборудованием.',
    personal: 'На индивидуальном занятии тренер сможет сосредоточиться на вашей технике.',
    group: 'Занятия в небольшой группе помогут выстроить регулярный график.'
  };

  quiz.addEventListener('change', () => {
    quizResult.hidden = true;
    recommendedFormat = '';
  });
  quiz.addEventListener('submit', event => {
    event.preventDefault();
    const answers = new FormData(quiz);
    const experience = answers.get('experience');
    const goal = answers.get('goal');
    const availability = answers.get('availability');

    if (goal === 'unsure') recommendedFormat = 'consultation';
    else if (experience === 'beginner') recommendedFormat = 'beginner';
    else if (goal === 'technique') recommendedFormat = 'personal';
    else recommendedFormat = 'group';

    const timing = {
      morning: 'При обсуждении записи можно выбрать утреннее время.',
      evening: 'При обсуждении записи можно выбрать вечернее время.',
      flexible: 'При записи можно обсудить время с тренером.'
    };
    if (recommendedFormat === 'group') {
      timing.morning = 'В расписании есть групповые занятия утром в понедельник и среду.';
      timing.evening = 'В расписании есть силовая тренировка вечером в пятницу.';
    }

    quizResult.hidden = false;
    quizResult.querySelector('h3').textContent = format.querySelector(`option[value="${recommendedFormat}"]`).textContent;
    quizResult.querySelector('p').textContent = `${recommendations[recommendedFormat]} ${timing[availability]}`;
  });
  quizLink.addEventListener('click', () => chooseFormat(recommendedFormat));

  let pendingRequest;
  let submitting = false;
  const submitButton = form.querySelector('button[type="submit"]');

  function signupData() {
    return {
      name: form.elements.name.value.trim(),
      phone: form.elements.phone.value.trim(),
      format: format.value,
      contactMethod: form.elements['contact-method'].value,
      email: emailInput.disabled ? undefined : emailInput.value.trim(),
      consent: form.elements.consent.checked,
      sessionDay: selectedSessionDay
    };
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting || form.hasAttribute('data-pages')) return;
    status.textContent = '';
    fields.forEach(id => setError(id, ''));
    const data = signupData();
    const { name, phone } = data;
    const digits = phone.replace(/\D/g, '');
    const errors = {};
    if (name.length < 2 || !/\p{L}/u.test(name)) errors.name = 'Введите имя, минимум 2 символа.';
    if (!/^[+\d\s().-]+$/.test(phone) || !/^[78]\d{10}$/.test(digits)) errors.phone = 'Введите 11 цифр номера, начиная с +7 или 8.';
    if (!format.value) errors.format = 'Выберите формат занятий.';
    if (!data.contactMethod) errors['contact-method'] = 'Выберите предпочтительный способ связи.';
    if (!emailInput.disabled && !emailInput.validity.valid) errors.email = 'Введите корректную электронную почту.';
    if (!form.elements.consent.checked) errors.consent = 'Для отправки заявки требуется согласие на обработку данных.';
    Object.entries(errors).forEach(([id, message]) => setError(id, message));
    const firstInvalid = fields.find(id => errors[id]);
    if (firstInvalid) {
      const invalid = document.getElementById(firstInvalid);
      const focusTarget = firstInvalid === 'contact-method' ? invalid.querySelector('input') : invalid;
      focusTarget.focus();
      return;
    }
    if (location.protocol === 'file:') {
      status.textContent = 'Для отправки откройте лендинг через сервер проекта.';
      return;
    }
    const fingerprint = JSON.stringify(data);
    if (pendingRequest?.fingerprint !== fingerprint) {
      pendingRequest = { fingerprint, requestId: crypto.randomUUID() };
    }
    submitting = true;
    submitButton.disabled = true;
    status.textContent = 'Отправляем заявку…';
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, requestId: pendingRequest.requestId }),
        signal: AbortSignal.timeout(12_000)
      });
      if (response.status === 409) pendingRequest = undefined;
      if (!response.ok) throw new Error('Submission failed');
      const saved = await response.json();
      if (saved.id !== pendingRequest.requestId) throw new Error('Missing confirmation');
      pendingRequest = undefined;
      // A visitor may edit another draft while the request is in flight.
      if (JSON.stringify(signupData()) === fingerprint) {
        form.reset();
        // Reset handlers update the form before the confirmation is announced.
        await Promise.resolve();
      }
      status.textContent = 'Заявка принята.';
    } catch {
      status.textContent = 'Не удалось подтвердить отправку. Проверьте соединение и попробуйте ещё раз.';
    } finally {
      submitting = false;
      submitButton.disabled = false;
    }
  });

  const dialog = document.querySelector('.policy-dialog');
  document.querySelectorAll('[data-open-policy]').forEach(button => button.addEventListener('click', () => {
    dialog.showModal();
    dialog.scrollTop = 0;
  }));
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.querySelectorAll('[data-policy-choice]').forEach(button => button.addEventListener('click', () => {
    const consent = form.elements.consent;
    consent.checked = button.dataset.policyChoice === 'accept';
    consent.dispatchEvent(new Event('change', { bubbles: true }));
    dialog.close();
  }));
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
})();
