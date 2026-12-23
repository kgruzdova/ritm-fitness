'use strict';

const list = document.getElementById('leads');
const table = document.getElementById('lead-table');
const stats = document.getElementById('stats');
const statsStatus = document.getElementById('stats-status');
const statsRange = document.getElementById('stats-range');
const statsDates = document.getElementById('stats-dates');
const statsOlder = document.getElementById('stats-older');
const statsNewer = document.getElementById('stats-newer');
const statsRetry = document.getElementById('stats-retry');
const periodButtons = document.querySelectorAll('[data-period]');
const listStatus = document.getElementById('list-status');
const retry = document.getElementById('retry');
const pagination = document.getElementById('pagination');
const previous = document.getElementById('previous');
const next = document.getElementById('next');
const dialog = document.querySelector('dialog');
const details = document.getElementById('details');
const detailStatus = document.getElementById('detail-status');
const detailRetry = document.getElementById('detail-retry');
const actions = document.getElementById('detail-actions');
const editForm = document.getElementById('lead-edit-form');
const editButton = document.getElementById('edit-lead');
const trashButton = document.getElementById('trash-lead');
const restoreButton = document.getElementById('restore-lead');
const detailLeadStatus = document.getElementById('detail-lead-status');
const statusFilter = document.getElementById('status-filter');
const viewButtons = document.querySelectorAll('[data-lead-view]');
const listActionStatus = document.getElementById('list-action-status');
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
let page = 1;
let openedId;
let openedLead;
let detailRequest = 0;
let listRequest = 0;
let view = 'active';
let savingDetails = false;
let period = 'all';
let offset = 0;
let statsRequest = 0;

const formatNames = {
  personal: 'Персональные тренировки', group: 'Групповые занятия',
  beginner: 'Старт для новичков', consultation: 'Консультация тренера',
  first: 'Первое групповое', help: 'Помогите определиться'
};
const methods = { telegram: 'Telegram', max: 'MAX', whatsapp: 'WhatsApp', email: 'Почта', phone: 'Звонок' };
const sources = { signup: 'Форма записи' };
const statuses = {
  new: 'Новая',
  in_progress: 'В работе',
  confirmed: 'Запись подтверждена',
  completed: 'Завершена',
  cancelled: 'Отменена'
};

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function appendOptions(select, entries) {
  for (const [value, label] of Object.entries(entries)) {
    const option = element('option', label);
    option.value = value;
    select.append(option);
  }
}

appendOptions(statusFilter, statuses);
appendOptions(detailLeadStatus, statuses);
appendOptions(editForm.elements.contactMethod, methods);
appendOptions(editForm.elements.format, formatNames);

async function getJson(path, options = {}) {
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(10_000) });
  if (response.status === 401) {
    location.replace('/admin');
    throw new Error('Сессия завершена.');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || 'Не удалось выполнить запрос.');
  }
  return response.json();
}

async function showDetails(id) {
  const request = ++detailRequest;
  openedId = id;
  openedLead = undefined;
  details.replaceChildren();
  details.hidden = false;
  actions.hidden = true;
  editForm.hidden = true;
  detailStatus.textContent = 'Загружаем заявку…';
  detailRetry.hidden = true;
  if (!dialog.open) dialog.showModal();
  try {
    const lead = await getJson(`/api/admin/leads/${encodeURIComponent(id)}`);
    if (request !== detailRequest || openedId !== id) return;
    openedLead = lead;
    const { received_at, source, status, deleted_at, payload } = lead;
    const fields = [
      ['Номер', id],
      ['Получена', dateFormatter.format(new Date(received_at))],
      ['Источник', sources[source] ?? source],
      ['Статус', statuses[status] ?? status],
      ['Имя', payload.name],
      ['Телефон', payload.phone],
      ['Почта', payload.email],
      ['Формат занятий', formatNames[payload.format] ?? payload.format],
      ['Предпочтительный способ связи', methods[payload.contactMethod] ?? payload.contactMethod],
      ['Согласие на обработку данных', payload.consent === undefined ? 'Не указано' : payload.consent ? 'Да' : 'Нет']
    ];
    if (payload.session) {
      const { name, day, time } = payload.session;
      fields.push(['Занятие при отправке заявки', `${name} · ${day}, ${time}`]);
    }
    if (deleted_at) fields.push(['Удалена', dateFormatter.format(new Date(deleted_at))]);
    for (const [label, value] of fields) {
      if (value !== undefined) details.append(element('dt', label), element('dd', value));
    }
    detailStatus.textContent = '';
    actions.hidden = false;
    editButton.hidden = trashButton.hidden = Boolean(deleted_at);
    document.getElementById('detail-status-control').hidden = Boolean(deleted_at);
    detailLeadStatus.value = status;
    restoreButton.hidden = !deleted_at;
  } catch {
    if (request !== detailRequest || openedId !== id) return;
    detailStatus.textContent = 'Не удалось загрузить заявку.';
    detailRetry.hidden = false;
  }
}

function updateLead(id, revision, changes) {
  return getJson(`/api/admin/leads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...changes, revision })
  });
}

function syncEditEmail() {
  const useEmail = editForm.elements.contactMethod.value === 'email';
  document.getElementById('edit-email-field').hidden = !useEmail;
  editForm.elements.email.disabled = !useEmail;
  editForm.elements.email.required = useEmail;
}

editForm.elements.contactMethod.addEventListener('change', syncEditEmail);
editButton.addEventListener('click', () => {
  const { payload } = openedLead;
  for (const name of ['name', 'phone', 'email', 'contactMethod', 'format']) {
    editForm.elements[name].value = payload[name] ?? '';
  }
  syncEditEmail();
  details.hidden = actions.hidden = true;
  editForm.hidden = false;
  detailStatus.textContent = '';
  editForm.elements.name.focus();
});
document.getElementById('cancel-edit').addEventListener('click', () => {
  editForm.hidden = true;
  details.hidden = actions.hidden = false;
  detailStatus.textContent = '';
  editButton.focus();
});

async function saveLeadDetails(changes) {
  if (savingDetails || !openedLead) return;
  const { id, revision } = openedLead;
  savingDetails = true;
  const controls = [editButton, trashButton, restoreButton, detailLeadStatus,
    ...editForm.querySelectorAll('button'), dialog.querySelector('form[method="dialog"] button')];
  controls.forEach(button => { button.disabled = true; });
  detailStatus.textContent = 'Сохраняем изменения…';
  try {
    await updateLead(id, revision, changes);
    if (changes.action === 'edit' || changes.action === 'status') {
      await showDetails(id);
      if (openedLead) detailStatus.textContent = changes.action === 'status' ? 'Статус сохранён.' : 'Изменения сохранены.';
    } else {
      dialog.close();
      listActionStatus.textContent = changes.action === 'trash' ? 'Заявка перемещена в удалённые.' : 'Заявка восстановлена.';
    }
    loadLeads();
    if (changes.action !== 'status') loadStats();
  } catch (error) {
    detailLeadStatus.value = openedLead?.status ?? '';
    detailStatus.textContent = error.message;
  } finally {
    controls.forEach(button => { button.disabled = false; });
    savingDetails = false;
  }
}

editForm.addEventListener('submit', event => {
  event.preventDefault();
  saveLeadDetails({ action: 'edit', fields: Object.fromEntries(new FormData(editForm)) });
});
trashButton.addEventListener('click', () => {
  if (confirm('Переместить заявку в раздел «Удалённые»? Её можно будет восстановить.')) {
    saveLeadDetails({ action: 'trash' });
  }
});
restoreButton.addEventListener('click', () => saveLeadDetails({ action: 'restore' }));
detailLeadStatus.addEventListener('change', () => saveLeadDetails({ action: 'status', status: detailLeadStatus.value }));
dialog.addEventListener('cancel', event => {
  if (savingDetails) event.preventDefault();
});

function renderStats({ total, periodTotal, formatCounts, unspecifiedCount, range }) {
  const countText = count => count.toLocaleString('ru-RU');
  const entries = Object.entries(formatNames).map(([format, label]) => [label, formatCounts[format] ?? 0]);
  if (unspecifiedCount) entries.push(['Формат не указан', unspecifiedCount]);
  document.getElementById('total-leads').textContent = countText(total);
  if (range) {
    const [start, end] = range.map(value => new Date(`${value}T00:00:00Z`));
    const options = period === 'year' ? { year: 'numeric' }
      : period === 'month' ? { month: 'long', year: 'numeric' }
        : { day: 'numeric', month: 'short', year: 'numeric' };
    const formatter = new Intl.DateTimeFormat('ru-RU', { ...options, timeZone: 'UTC' });
    end.setUTCDate(end.getUTCDate() - 1);
    statsDates.textContent = period === 'week' ? formatter.formatRange(start, end) : formatter.format(start);
  }
  statsStatus.textContent = range
    ? (periodTotal ? `За период: ${countText(periodTotal)}` : 'За выбранный период заявок нет.')
    : (periodTotal ? '' : 'Заявок пока нет.');
  stats.replaceChildren(...entries.map(([label, count]) => {
    const row = document.createElement('div');
    const value = document.createElement('dd');
    const meter = document.createElement('meter');
    meter.max = Math.max(1, periodTotal);
    meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    value.append(meter, element('strong', countText(count)));
    row.append(element('dt', label), value);
    return row;
  }));
}

async function loadStats() {
  const request = ++statsRequest;
  stats.replaceChildren();
  statsStatus.textContent = 'Загружаем статистику…';
  statsDates.textContent = '…';
  statsRange.hidden = period === 'all';
  statsOlder.disabled = offset >= 999;
  statsNewer.disabled = offset === 0;
  statsRetry.hidden = true;
  try {
    const data = await getJson(`/api/admin/lead-stats?period=${period}&offset=${offset}`);
    if (request === statsRequest) renderStats(data);
  } catch {
    if (request !== statsRequest) return;
    statsStatus.textContent = 'Не удалось загрузить статистику.';
    statsRetry.hidden = false;
  }
}

async function loadLeads() {
  const request = ++listRequest;
  list.replaceChildren();
  table.hidden = true;
  listStatus.textContent = 'Загружаем заявки…';
  retry.hidden = true;
  pagination.hidden = true;
  try {
    const params = new URLSearchParams({ page, view, status: view === 'active' ? statusFilter.value : '' });
    const { items, hasNext } = await getJson(`/api/admin/leads?${params}`);
    if (request !== listRequest) return;
    if (!items.length && page > 1) {
      page -= 1;
      return loadLeads();
    }
    listStatus.textContent = items.length ? '' : view === 'deleted'
      ? 'Удалённых заявок нет.'
      : statusFilter.value ? 'Заявок с таким статусом нет.' : 'Заявок пока нет.';
    for (const lead of items) {
      const row = document.createElement('tr');
      const name = document.createElement('td');
      const button = element('button', lead.name || 'Открыть заявку');
      button.type = 'button';
      button.className = 'lead-name';
      button.setAttribute('aria-label', `Открыть заявку · ${lead.name || 'Имя не указано'}`);
      button.addEventListener('click', () => showDetails(lead.id));
      name.append(button);
      const method = element('td', methods[lead.contactMethod] ?? 'Не указан');
      if (lead.contactMethod === 'email' && lead.email) {
        const address = element('span', lead.email);
        address.className = 'lead-email';
        method.append(address);
      }
      row.append(
        element('td', dateFormatter.format(new Date(lead.received_at))),
        element('td', sources[lead.source] ?? lead.source),
        name,
        element('td', lead.phone ?? 'Не указан'),
        method,
        element('td', formatNames[lead.format] ?? 'Не указан'),
        statusCell(lead)
      );
      list.append(row);
    }
    table.hidden = items.length === 0;
    pagination.hidden = page === 1 && !hasNext;
    previous.disabled = page === 1;
    next.disabled = !hasNext;
    document.getElementById('page-number').textContent = String(page);
  } catch {
    if (request !== listRequest) return;
    listStatus.textContent = 'Не удалось загрузить заявки.';
    retry.hidden = false;
  }
}

setInterval(() => {
  if (document.visibilityState !== 'visible' || view !== 'active' || savingDetails) return;
  loadLeads();
  loadStats();
}, 15_000);

function statusCell(lead) {
  const cell = document.createElement('td');
  if (view === 'deleted') {
    cell.textContent = statuses[lead.status] ?? 'Не указан';
    return cell;
  }
  const select = document.createElement('select');
  select.className = 'lead-status';
  select.setAttribute('aria-label', `Статус заявки · ${lead.name || 'Имя не указано'}`);
  appendOptions(select, statuses);
  select.value = lead.status;
  select.addEventListener('change', async () => {
    select.disabled = true;
    listActionStatus.textContent = 'Сохраняем статус…';
    try {
      const updated = await updateLead(lead.id, lead.revision, { action: 'status', status: select.value });
      lead.status = select.value;
      lead.revision = updated.revision;
      listActionStatus.textContent = 'Статус сохранён.';
      if (statusFilter.value && statusFilter.value !== lead.status) loadLeads();
    } catch (error) {
      select.value = lead.status;
      listActionStatus.textContent = error.message;
      loadLeads();
    } finally {
      select.disabled = false;
    }
  });
  cell.append(select);
  return cell;
}

viewButtons.forEach(button => button.addEventListener('click', () => {
  view = button.dataset.leadView;
  viewButtons.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  document.getElementById('status-filter-label').hidden = view === 'deleted';
  page = 1;
  listActionStatus.textContent = '';
  loadLeads();
}));
statusFilter.addEventListener('change', () => {
  page = 1;
  listActionStatus.textContent = '';
  loadLeads();
});
previous.addEventListener('click', () => { page -= 1; loadLeads(); });
next.addEventListener('click', () => { page += 1; loadLeads(); });
retry.addEventListener('click', loadLeads);
detailRetry.addEventListener('click', () => showDetails(openedId));
dialog.addEventListener('close', () => { openedId = openedLead = undefined; });
periodButtons.forEach(button => button.addEventListener('click', () => {
  period = button.dataset.period;
  offset = 0;
  periodButtons.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  loadStats();
}));
statsOlder.addEventListener('click', () => { offset += 1; loadStats(); });
statsNewer.addEventListener('click', () => { offset -= 1; loadStats(); });
statsRetry.addEventListener('click', loadStats);
loadStats();
loadLeads();
