'use strict';

// 【設定區】沿用原本 Google 試算表及攻略來源。
const SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=910884964&single=true&output=csv';
const RAID_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=226490453&single=true&output=csv';
const FC_TIME_ZONE = 'Asia/Taipei';
const CALENDAR_START_OFFSET = -14;
const CALENDAR_END_OFFSET = 14;
const CALENDAR_PAGE_DAYS = CALENDAR_END_OFFSET - CALENDAR_START_OFFSET + 1;
const FETCH_TIMEOUT_MS = 12000;
// RL 不維護獨立名冊；表單及試算表的編輯權限由管理者個別配置。
const ROLE_TYPES = [
  { name: '坦克', className: 'tank' },
  { name: '治療', className: 'healer' },
  { name: '近戰輸出', className: 'melee' },
  { name: '遠敏', className: 'ranged' },
  { name: '魔法輸出', className: 'caster' }
];
const raidGuides = [
  {
    id: 'U_TWoS',
    title: '幻青龍塔位圖',
    images: ['Unreal_The Wreath of Snakes_pos.png'],
    macro: '/p 【升龍踩塔（北A基準）】\n/p 　MT/D1　　　ST/D2\n/p 　(左上)　▲　(右上)\n/p 　　　　 中心\n/p 　(左下)　　　(右下)\n/p 　H1/D3　　　H2/D4\n/p ※無點名踩塔，有黃圈點名閃開塔範圍'
  },
  {
    id: 'm6s',
    title: 'M6S 動物園階段 - 減傷與拉怪站位',
    images: [],
    note: '攻略草稿，站位圖尚未提供；巨集內容待 RL 確認。',
    macro: '/p 【M6S 動物園分配】\n/p W1: MT接大怪 / ST拉小怪\n/p 死刑注意開大減傷'
  }
];

// 【共用工具】
const byId = id => document.getElementById(id);
function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function setStatus(el, message, isError = false) {
  el.textContent = message;
  el.classList.toggle('status-error', isError);
}

// 正確處理 UTF-8 BOM、逗號、引號跳脫、CRLF、引號欄位內換行。
function parseCSV(input) {
  const text = String(input).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', state = 'plain';
  const pushCell = () => { row.push(cell.trim()); cell = ''; state = 'plain'; };
  const pushRow = () => { pushCell(); if (row.some(v => v !== '')) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'quoted') {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else state = 'closed';
      } else cell += c;
    } else if (c === ',') {
      pushCell();
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      pushRow();
    } else if (state === 'closed') {
      if (!/\s/.test(c)) throw new Error('CSV 引號欄位格式錯誤');
    } else if (c === '"' && cell.trim() === '') {
      cell = ''; state = 'quoted';
    } else if (c === '"') {
      throw new Error('CSV 引號欄位格式錯誤');
    } else cell += c;
  }
  if (state === 'quoted') throw new Error('CSV 引號未結束');
  if (cell !== '' || row.length || state === 'closed') pushRow();
  return rows;
}

// 保留現有欄位位置：成員表 B=名稱、C=職能；排程表 A:E=日期、時間、副本、缺額/狀態、RL。
// 尚未取得實際表頭，因此不對欄名作推測；至少檢查欄數與資料格式。
async function fetchCSV(url, minColumns) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    const body = await response.text();
    if (/text\/html|application\/json/i.test(contentType) || /^\s*<(?:!doctype|html|head|body|\?xml)/i.test(body.replace(/^\uFEFF/, ''))) {
      throw new Error('試算表回傳的內容不是 CSV，請確認發布設定');
    }
    const rows = parseCSV(body);
    if (!rows.length || rows[0].length < minColumns) throw new Error('CSV 表頭不足或試算表未發布');
    return rows.slice(1);
  } finally {
    clearTimeout(timer);
  }
}

// 行事曆使用台灣時區的日期計算，再以 UTC 日曆做日期加減，避免裝置時區不同。
function dayKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}
function todayInFCZone(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: FC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = type => Number(parts.find(p => p.type === type).value);
  return new Date(Date.UTC(value('year'), value('month') - 1, value('day')));
}
function offsetDay(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}
function normalizeDate(value) {
  const match = String(value || '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=$|\s|T)/);
  if (!match) return '';
  const year = +match[1], month = +match[2], day = +match[3];
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? dayKey(date) : '';
}
function formatTime(value) {
  const text = String(value || '').trim();
  // RL 可保留「待定」等文字；標準時間統一為 HH:mm。
  const match = text.match(/^(?:(上午|下午|AM|PM)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(上午|下午|AM|PM)?$/i);
  if (!match || (match[1] && match[5])) return text;
  let hour = Number(match[2]);
  const min = Number(match[3]);
  const period = (match[1] || match[5] || '').toUpperCase();
  if (min > 59 || (match[4] && Number(match[4]) > 59) || (period ? hour < 1 || hour > 12 : hour > 23)) return text;
  if (period) hour = hour % 12 + ((period === '下午' || period === 'PM') ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
function timeSortValue(time) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '99:99';
}
function classifyRaidStatus(status) {
  const text = String(status || '');
  if (/取消|延期|延後|暫停|停止|不出團|無法成團|不成團/.test(text)) return { className: 'cancelled', prefix: '⏸️ ' };
  if (/缺|未滿|不滿|未成團|未滿團|招募|候補未滿/.test(text)) return { className: 'recruiting', prefix: '🔥 ' };
  if (/^(滿|滿員|滿團|已滿|已滿團|已滿員)$/.test(text.trim()) || /已成團|成團|正常出團|^正常$/.test(text)) return { className: 'formed', prefix: '✅ ' };
  return { className: '', prefix: '' };
}
function parseRaidRows(rows) {
  const raids = [];
  let skipped = 0;
  for (const row of rows) {
    const date = normalizeDate(row[0]);
    if (!date || !row[2]) { skipped++; continue; }
    raids.push({ date, time: formatTime(row[1]), dungeon: row[2], missing: row[3] || '招募中', rl: row[4] || '未指定' });
  }
  raids.sort((a, b) => a.date.localeCompare(b.date) || timeSortValue(a.time).localeCompare(timeSortValue(b.time)));
  return { raids, skipped };
}

// 【行事曆】唯讀；不新增出團時間輸入或修改功能。
// 以首頁初次成功讀取時的台灣日期為基準；每次移動完整的 29 日，不重疊也不跳漏日期。
function calendarPageRange(anchor, pageIndex = 0) {
  const shift = pageIndex * CALENDAR_PAGE_DAYS;
  const start = offsetDay(anchor, CALENDAR_START_OFFSET + shift);
  return { start, end: offsetDay(start, CALENDAR_PAGE_DAYS - 1), days: CALENDAR_PAGE_DAYS };
}
function renderCalendarUI(raids, today = todayInFCZone(), anchor = today, pageIndex = 0) {
  const grid = byId('calendar-grid');
  const todayStr = dayKey(today);
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const { start, end, days } = calendarPageRange(anchor, pageIndex);
  byId('date-range-label').textContent = `${dayKey(start)} ~ ${dayKey(end)}（台灣時間）`;
  const raidsByDate = new Map();
  for (const raid of raids) {
    if (!raidsByDate.has(raid.date)) raidsByDate.set(raid.date, []);
    raidsByDate.get(raid.date).push(raid);
  }
  const frag = document.createDocumentFragment();
  let visibleRaids = 0;
  for (let i = 0; i < days; i++) {
    const date = offsetDay(start, i), key = dayKey(date), isToday = key === todayStr;
    const dayBox = createEl('div', isToday ? 'cal-day today' : 'cal-day');
    dayBox.dataset.date = key;
    const header = createEl('div', 'cal-date');
    header.append(createEl('span', '', `${date.getUTCMonth() + 1}/${date.getUTCDate()} (${weekdays[date.getUTCDay()]})`));
    if (isToday) header.append(createEl('span', '', '今天'));
    dayBox.append(header);
    for (const raid of raidsByDate.get(key) || []) {
      visibleRaids++;
      const status = classifyRaidStatus(raid.missing);
      const item = createEl('div', `raid-item ${status.className}`.trim());
      item.append(createEl('span', 'raid-title', `${status.prefix}${raid.time ? `[${raid.time}] ` : ''}${raid.dungeon}`));
      item.append(createEl('span', 'raid-meta', `${raid.missing} · RL: ${raid.rl}`));
      dayBox.append(item);
    }
    frag.append(dayBox);
  }
  grid.replaceChildren(frag);
  return visibleRaids;
}
// 已成功讀取的排程留在記憶體；翻頁不發出新的 Google Sheets 請求。
let calendarData = null;
let calendarAnchor = null;
let calendarPageIndex = 0;
function setCalendarNavigationAvailability(enabled) {
  for (const id of ['calendar-prev', 'calendar-today', 'calendar-next']) {
    const button = byId(id);
    if (button) button.disabled = !enabled;
  }
}
function renderCalendarPage() {
  if (!calendarData || !calendarAnchor) return;
  const { raids, skipped } = calendarData;
  const count = renderCalendarUI(raids, todayInFCZone(), calendarAnchor, calendarPageIndex);
  setStatus(byId('calendar-status'), `${count ? `此期間共 ${count} 筆出團排程。` : '此期間尚無出團排程。'}${skipped ? ` ${skipped} 筆格式不完整的資料未顯示。` : ''}`);
}
function changeCalendarPage(delta) {
  if (!calendarData || (delta !== -1 && delta !== 1)) return;
  calendarPageIndex += delta;
  renderCalendarPage();
}
function resetCalendarPage() {
  if (!calendarData) return;
  calendarAnchor = todayInFCZone();
  calendarPageIndex = 0;
  renderCalendarPage();
}
async function initCalendar() {
  const grid = byId('calendar-grid'), status = byId('calendar-status'), retry = byId('calendar-retry');
  retry.hidden = true;
  calendarData = null;
  setCalendarNavigationAvailability(false);
  byId('date-range-label').textContent = '';
  grid.setAttribute('aria-busy', 'true');
  setStatus(status, '正在載入出團排程…');
  grid.replaceChildren();
  try {
    const { raids, skipped } = parseRaidRows(await fetchCSV(RAID_CSV_URL, 5));
    if (!raids.length && skipped) throw new Error('排程資料格式無法辨識');
    calendarData = { raids, skipped };
    calendarAnchor = todayInFCZone();
    calendarPageIndex = 0;
    renderCalendarPage();
    setCalendarNavigationAvailability(true);
  } catch (error) {
    // 不以空行事曆或範例資料假裝讀取成功。
    calendarData = null;
    setCalendarNavigationAvailability(false);
    byId('date-range-label').textContent = '';
    grid.replaceChildren();
    setStatus(status, '無法讀取出團排程，請稍後重試或向 RL 確認。', true);
    retry.hidden = false;
    console.warn('出團排程讀取失敗：', error.message);
  } finally {
    grid.setAttribute('aria-busy', 'false');
  }
}

// 【成員名冊】Map 避免特殊名稱變更物件原型。
function parseMemberRows(rows) {
  const members = new Map();
  let skipped = 0;
  for (const row of rows) {
    const name = row[1];
    const roles = [...new Set(String(row[2] || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean))];
    if (!name || !roles.length) { skipped++; continue; }
    // 維持原邏輯：同一完整名稱以試算表較後方的有效列為準。
    members.set(name, { name, roles });
  }
  return { members: [...members.values()], skipped };
}
function renderStats(members) {
  const frag = document.createDocumentFragment();
  for (const role of ROLE_TYPES) {
    const box = createEl('div', 'stat-box');
    const label = createEl('span', role.className, role.name);
    const count = members === null ? '—' : members.filter(m => m.roles.includes(role.name)).length;
    box.append(label, createEl('span', 'stat-count', count));
    frag.append(box);
  }
  byId('stats-bar').replaceChildren(frag);
}
function memberCard(member) {
  const card = createEl('div', 'member-card');
  card.append(createEl('div', 'member-name', member.name));
  const tags = createEl('div', 'role-tags');
  for (const role of member.roles) {
    const type = ROLE_TYPES.find(rt => rt.name === role);
    tags.append(createEl('span', `tag ${type ? type.className : ''}`.trim(), role));
  }
  card.append(tags);
  const assigned = partyAssignedSlot(member.name, partyDraft);
  if (assigned) card.append(createEl('p', 'party-member-assigned', `已編入 ${assigned}`));
  return card;
}
function normalizedSearch(text) {
  return String(text || '').normalize('NFKC').toLocaleLowerCase('zh-TW').trim();
}
let rosterMembers = null;
let selectedRole = '';
function renderMemberResults() {
  if (rosterMembers === null) return;
  const query = normalizedSearch(byId('name-search').value);
  const visible = rosterMembers.filter(m => (!selectedRole || m.roles.includes(selectedRole)) && normalizedSearch(m.name).includes(query));
  const list = byId('member-list');
  list.replaceChildren(...visible.map(memberCard));
  if (!visible.length) list.append(createEl('p', 'section-sub', rosterMembers.length ? '找不到符合條件的成員。' : '目前尚無成員職能登記。'));
  byId('member-count').textContent = `${visible.length} / ${rosterMembers.length} 人`;
  for (const button of byId('filter-bar').querySelectorAll('button')) {
    const active = button.dataset.role === selectedRole;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}
function setupFilters() {
  const bar = byId('filter-bar');
  const roles = [{ name: '全部', value: '' }, ...ROLE_TYPES.map(r => ({ name: r.name, value: r.name }))];
  const frag = document.createDocumentFragment();
  for (const role of roles) {
    const button = createEl('button', 'filter-btn', role.name);
    button.type = 'button'; button.dataset.role = role.value;
    button.disabled = true;
    button.setAttribute('aria-pressed', String(role.value === selectedRole));
    button.classList.toggle('active', role.value === selectedRole);
    button.addEventListener('click', () => { selectedRole = role.value; renderMemberResults(); });
    frag.append(button);
  }
  bar.replaceChildren(frag);
  byId('name-search').addEventListener('input', renderMemberResults);
}
function setFilterAvailability(enabled) {
  byId('name-search').disabled = !enabled;
  byId('filter-bar').querySelectorAll('button').forEach(button => { button.disabled = !enabled; });
}
async function initRoles() {
  const list = byId('member-list'), status = byId('roster-status'), retry = byId('roster-retry');
  retry.hidden = true;
  rosterMembers = null;
  setFilterAvailability(false);
  list.setAttribute('aria-busy', 'true');
  setStatus(status, '正在載入最新職能資料…');
  renderStats(null);
  list.replaceChildren();
  byId('member-count').textContent = '';
  renderParty();
  try {
    const { members, skipped } = parseMemberRows(await fetchCSV(SHEET_CSV_URL, 3));
    if (!members.length && skipped) throw new Error('成員資料格式無法辨識');
    rosterMembers = members;
    renderStats(members);
    setFilterAvailability(true);
    reconcileParty();
    renderMemberResults();
    setStatus(status, `共 ${members.length} 位已登記成員。${skipped ? ` ${skipped} 筆格式不完整的資料未顯示。` : ''}`);
  } catch (error) {
    setStatus(status, '無法讀取試算表資料，請稍後重試。', true);
    retry.hidden = false;
    console.warn('成員職能讀取失敗：', error.message);
  } finally {
    list.setAttribute('aria-busy', 'false');
    if (byId('party-grid')) byId('party-grid').setAttribute('aria-busy', 'false');
  }
}

// 【RL 組隊】本機草稿；不寫入 Google 試算表、不修改排程。
const PARTY_STORAGE_KEY = 'ff14-fc-web:party:v1';
const PARTY_SLOTS = [
  { id: 'MT', role: '坦克' }, { id: 'ST', role: '坦克' },
  { id: 'H1', role: '治療' }, { id: 'H2', role: '治療' },
  { id: 'D1', role: '近戰輸出' }, { id: 'D2', role: '近戰輸出' },
  { id: 'D3', role: '遠敏' }, { id: 'D4', role: '魔法輸出' }
];
const PARTY_DPS_ROLES = ['近戰輸出', '遠敏', '魔法輸出'];
const PARTY_D2_ROLES = PARTY_DPS_ROLES;
function emptyPartyDraft() {
  return { raid: '', d2Role: '近戰輸出', assignments: Object.fromEntries(PARTY_SLOTS.map(slot => [slot.id, ''])) };
}
function partySlotRole(slotId, draft) {
  return slotId === 'D2' ? draft.d2Role : PARTY_SLOTS.find(slot => slot.id === slotId)?.role;
}
// DD 位置使用優先職能排序，但不限制為單一 DPS 職能。
function isPartyDpsSlot(slotId) {
  return ['D1', 'D2', 'D3', 'D4'].includes(slotId);
}
function partyMemberEligible(member, draft, slotId) {
  const role = partySlotRole(slotId, draft);
  if (!role || !member || !Array.isArray(member.roles)) return false;
  return isPartyDpsSlot(slotId)
    ? member.roles.some(r => PARTY_DPS_ROLES.includes(r))
    : member.roles.includes(role);
}
function partyAssignedSlot(name, draft) {
  return PARTY_SLOTS.find(slot => draft.assignments[slot.id] === name && name !== '')?.id || '';
}
function sanitizePartyDraft(value, members = null) {
  const draft = emptyPartyDraft();
  if (!value || typeof value !== 'object') return draft;
  if (typeof value.raid === 'string') draft.raid = value.raid.slice(0, 80);
  if (PARTY_D2_ROLES.includes(value.d2Role)) draft.d2Role = value.d2Role;
  const used = new Set();
  const memberMap = members === null ? null : new Map(members.map(member => [member.name, member]));
  for (const slot of PARTY_SLOTS) {
    const name = value.assignments?.[slot.id];
    if (typeof name !== 'string' || !name || used.has(name)) continue;
    if (memberMap !== null && !partyMemberEligible(memberMap.get(name), draft, slot.id)) continue;
    draft.assignments[slot.id] = name;
    used.add(name);
  }
  return draft;
}
function partyCandidates(members, draft, slotId) {
  const role = partySlotRole(slotId, draft);
  if (!role) return [];
  const usedElsewhere = new Set(PARTY_SLOTS.filter(slot => slot.id !== slotId).map(slot => draft.assignments[slot.id]).filter(Boolean));
  const available = (members || []).filter(member => partyMemberEligible(member, draft, slotId) && !usedElsewhere.has(member.name));
  // 穩定排序：符合位置優先職能的成員排最前，其餘 DD 保留原名冊順序。
  return isPartyDpsSlot(slotId)
    ? available.sort((a, b) => Number(b.roles.includes(role)) - Number(a.roles.includes(role)))
    : available;
}
function assignPartyMember(draft, members, slotId, name) {
  if (!PARTY_SLOTS.some(slot => slot.id === slotId)) return null;
  if (name !== '' && !partyCandidates(members, draft, slotId).some(member => member.name === name)) return null;
  return { ...draft, assignments: { ...draft.assignments, [slotId]: name } };
}
function changePartyD2Role(draft, members, role) {
  if (!PARTY_D2_ROLES.includes(role)) return null;
  return sanitizePartyDraft({ ...draft, d2Role: role }, members);
}
function missingPartySlots(draft) {
  return PARTY_SLOTS.filter(slot => !draft.assignments[slot.id]).map(slot => slot.id);
}
function safeDiscordText(text) {
  // 避免成員名稱或標題內的換行、@everyone 等造成不預期的多行訊息或通知。
  return String(text).replace(/\s+/g, ' ').trim().replace(/@/g, '@\u200b');
}
function formatPartyMessage(draft) {
  const missing = missingPartySlots(draft);
  const raid = safeDiscordText(draft.raid);
  const lines = [`【倦鳥月港｜${raid || '副本揪團'}】`, `隊伍編成：${8 - missing.length} / 8 人`, ''];
  for (const slot of PARTY_SLOTS) {
    const name = safeDiscordText(draft.assignments[slot.id]);
    const role = partySlotRole(slot.id, draft);
    // 有人入組的 DD 只標示位置 ID，避免把優先職能誤寫成實際出戰職能。
    const label = isPartyDpsSlot(slot.id) ? slot.id : `${slot.id}（${role}）`;
    lines.push(`${label}：${name || '招募中'}`);
  }
  lines.push('', missing.length ? `尚缺：${missing.join('、')}` : '隊伍已滿。');
  return lines.join('\n');
}
let partyDraft = emptyPartyDraft();
let partyStorageAvailable = true;
function readPartyDraft() {
  try { return sanitizePartyDraft(JSON.parse(localStorage.getItem(PARTY_STORAGE_KEY) || 'null')); }
  catch (error) {
    // 損毀 JSON 只捨棄該草稿；安全設定限制 localStorage 時則降級至記憶體。
    if (!(error instanceof SyntaxError)) partyStorageAvailable = false;
    return emptyPartyDraft();
  }
}
function savePartyDraft() {
  try { localStorage.setItem(PARTY_STORAGE_KEY, JSON.stringify(partyDraft)); partyStorageAvailable = true; return true; }
  catch { partyStorageAvailable = false; return false; }
}
function partyFeedback(message, error = false) {
  const suffix = partyStorageAvailable ? '（僅儲存於目前瀏覽器，不會修改試算表。）' : '（瀏覽器無法儲存草稿，重整後可能遺失。）';
  setStatus(byId('party-status'), `${message}${suffix}`, error);
}
function renderPartySummary() {
  if (rosterMembers === null) {
    byId('party-count').textContent = '— / 8';
    byId('party-progress').value = 0;
    byId('party-missing').textContent = '尚未載入成員名冊，不能確認隊伍編成。';
    byId('party-message').textContent = '載入名冊後即可預覽揪團訊息。';
    return;
  }
  const missing = missingPartySlots(partyDraft);
  const count = 8 - missing.length;
  byId('party-count').textContent = `${count} / 8`;
  byId('party-progress').value = count;
  byId('party-missing').textContent = missing.length ? `尚缺：${missing.join('、')}` : '8 人已完成編成。';
  byId('party-message').textContent = formatPartyMessage(partyDraft);
  byId('party-reset').disabled = count === 0;
}
function renderParty(focusSlot = '') {
  const grid = byId('party-grid');
  if (!grid) return;
  const ready = rosterMembers !== null;
  byId('party-raid').disabled = !ready;
  byId('party-d2').disabled = !ready;
  byId('party-copy').disabled = !ready;
  byId('party-reset').disabled = !ready;
  byId('party-raid').value = partyDraft.raid;
  byId('party-d2').value = partyDraft.d2Role;
  const frag = document.createDocumentFragment();
  for (const slot of PARTY_SLOTS) {
    const role = partySlotRole(slot.id, partyDraft);
    const type = ROLE_TYPES.find(item => item.name === role);
    const selected = ready ? partyDraft.assignments[slot.id] : '';
    const card = createEl('div', `party-slot role-${type.className}${selected ? ' filled' : ''}`);
    card.dataset.slot = slot.id;
    const title = createEl('label', 'party-slot-title');
    title.htmlFor = `party-slot-${slot.id}`;
    title.append(createEl('strong', '', slot.id), createEl('span', '', isPartyDpsSlot(slot.id) ? `優先 ${role}` : role));
    const select = createEl('select', 'party-select');
    select.id = `party-slot-${slot.id}`;
    select.disabled = !ready;
    const placeholder = createEl('option', '', '未分配 / 招募中');
    placeholder.value = '';
    select.append(placeholder);
    const candidates = ready ? partyCandidates(rosterMembers, partyDraft, slot.id) : [];
    const addCandidate = (parent, member) => {
      const dpsRoles = member.roles.filter(r => PARTY_DPS_ROLES.includes(r));
      const text = isPartyDpsSlot(slot.id) ? `${member.name}｜${dpsRoles.join('、')}` : member.name;
      const option = createEl('option', '', text);
      option.value = member.name;
      parent.append(option);
    };
    if (isPartyDpsSlot(slot.id)) {
      const preferred = candidates.filter(member => member.roles.includes(role));
      const other = candidates.filter(member => !member.roles.includes(role));
      for (const [label, group] of [[`優先：${role}`, preferred], ['其他輸出成員', other]]) {
        if (!group.length) continue;
        const optgroup = createEl('optgroup');
        optgroup.label = label;
        group.forEach(member => addCandidate(optgroup, member));
        select.append(optgroup);
      }
    } else {
      candidates.forEach(member => addCandidate(select, member));
    }
    select.value = selected;
    select.addEventListener('change', () => {
      const next = assignPartyMember(partyDraft, rosterMembers || [], slot.id, select.value);
      if (!next) { partyFeedback('此成員不符合職能或已被編入其他位置。', true); renderParty(slot.id); return; }
      partyDraft = next;
      savePartyDraft();
      renderParty(slot.id);
      renderMemberResults();
      partyFeedback(next.assignments[slot.id] ? `${slot.id} 已更新。` : `${slot.id} 已清除。`);
    });
    const others = candidates.filter(member => member.name !== selected).length;
    const preferredCount = candidates.filter(member => member.name !== selected && member.roles.includes(role)).length;
    const selectedDps = isPartyDpsSlot(slot.id) ? candidates.find(member => member.name === selected)?.roles.filter(r => PARTY_DPS_ROLES.includes(r)).join('、') : '';
    const noteText = !ready ? '等待名冊資料' : selected
      ? `已編入${selectedDps ? ` · 可出戰：${selectedDps}` : ''} · ${others} 位可替換`
      : isPartyDpsSlot(slot.id) ? `優先 ${preferredCount} 位 · 其他 DD ${others - preferredCount} 位` : `${others} 位候選成員`;
    const note = createEl('p', 'party-slot-note', noteText);
    card.append(title, select, note);
    frag.append(card);
  }
  grid.replaceChildren(frag);
  grid.setAttribute('aria-busy', String(!ready && byId('member-list').getAttribute('aria-busy') === 'true'));
  renderPartySummary();
  if (focusSlot) byId(`party-slot-${focusSlot}`)?.focus();
}
function initParty() {
  if (!byId('party-grid')) return;
  partyDraft = readPartyDraft();
  byId('party-d2').addEventListener('change', event => {
    if (rosterMembers === null) return;
    const previous = partyDraft.assignments.D2;
    const next = changePartyD2Role(partyDraft, rosterMembers, event.target.value);
    if (!next) return;
    partyDraft = next;
    savePartyDraft();
    renderParty();
    renderMemberResults();
    partyFeedback(previous && next.assignments.D2 ? 'D2 優先職能已切換，原成員保留。' : 'D2 優先職能已切換。');
  });
  byId('party-raid').addEventListener('input', event => {
    partyDraft.raid = event.target.value.slice(0, 80);
    savePartyDraft();
    renderPartySummary();
    partyFeedback('副本名稱已更新。');
  });
  byId('party-reset').addEventListener('click', () => {
    if (rosterMembers === null) return;
    partyDraft = { ...partyDraft, assignments: emptyPartyDraft().assignments };
    savePartyDraft();
    renderParty();
    renderMemberResults();
    partyFeedback('已清空所有隊伍位置，保留副本名稱及 D2 優先職能。');
  });
  byId('party-copy').addEventListener('click', async () => {
    if (rosterMembers === null) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(formatPartyMessage(partyDraft));
      partyFeedback('已複製 Discord 揪團訊息！');
    } catch {
      byId('party-message').closest('details').open = true;
      partyFeedback('無法自動複製，請手動選取下方預覽文字。', true);
    }
  });
  renderParty();
}
function reconcileParty() {
  if (!byId('party-grid') || rosterMembers === null) return;
  const old = partyDraft;
  partyDraft = sanitizePartyDraft(old, rosterMembers);
  const removed = PARTY_SLOTS.filter(slot => old.assignments[slot.id] && !partyDraft.assignments[slot.id]).map(slot => slot.id);
  // 只在有失效位置時改寫；未進行組隊操作則不建立額外暫存。
  if (removed.length) savePartyDraft();
  renderParty();
  partyFeedback(removed.length ? `名冊資料已更新，${removed.join('、')} 的原成員不再符合職能或已不在名冊中，已釋出。` : '可以開始編成隊伍。');
}

// 【副本攻略】
function initGuides() {
  const select = byId('raid-select');
  select.replaceChildren(...raidGuides.map(guide => {
    const option = createEl('option', '', guide.title);
    option.value = guide.id;
    return option;
  }));
  select.addEventListener('change', renderGuide);
  renderGuide();
}
function renderGuide() {
  const guide = raidGuides.find(g => g.id === byId('raid-select').value);
  const viewer = byId('guide-viewer');
  viewer.replaceChildren();
  if (!guide) { viewer.append(createEl('p', 'section-sub', '目前沒有可用攻略。')); return; }
  const images = guide.images || (guide.image ? [guide.image] : []);
  if (guide.note) viewer.append(createEl('p', 'section-sub guide-note', guide.note));
  if (!images.length && !guide.note) viewer.append(createEl('p', 'section-sub guide-note', '攻略圖片尚未提供。'));
  images.forEach((src, index) => {
    const img = createEl('img');
    img.alt = `${guide.title}（圖 ${index + 1}）`;
    img.addEventListener('error', () => img.replaceWith(createEl('p', 'section-sub guide-note status-error', '無法載入攻略圖片，請向 RL 確認。')), { once: true });
    img.src = src;
    viewer.append(img);
  });
  if (guide.macro) {
    const box = createEl('div', 'macro-box');
    const toolbar = createEl('div', 'macro-toolbar');
    const status = createEl('span', 'section-sub', '遊戲巨集');
    status.setAttribute('role', 'status');
    const copy = createEl('button', 'copy-btn', '複製巨集');
    copy.type = 'button';
    const macro = createEl('pre', 'macro-text', guide.macro);
    copy.addEventListener('click', async () => {
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(guide.macro);
        status.textContent = '已複製！';
      } catch {
        status.textContent = '無法自動複製，請手動選取下方巨集文字。';
      }
    });
    toolbar.append(status, copy);
    box.append(toolbar, macro);
    viewer.append(box);
  }
}

// 頁面載入後僅初始化該頁實際存在的功能。
if (byId('calendar-grid')) {
  byId('calendar-prev')?.addEventListener('click', () => changeCalendarPage(-1));
  byId('calendar-next')?.addEventListener('click', () => changeCalendarPage(1));
  byId('calendar-today')?.addEventListener('click', resetCalendarPage);
  byId('calendar-retry').addEventListener('click', initCalendar);
  initCalendar();
}
if (byId('stats-bar')) {
  setupFilters();
  initParty();
  byId('roster-retry').addEventListener('click', initRoles);
  initRoles();
}
if (byId('raid-select')) initGuides();
