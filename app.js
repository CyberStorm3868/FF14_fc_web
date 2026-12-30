'use strict';

// 【設定區】沿用原本 Google 試算表及攻略來源。
const SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=910884964&single=true&output=csv';
const RAID_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=226490453&single=true&output=csv';
// v1.1.0 自助揪團需獨立部署，填入兩個網址後才啟用（不可放共用密碼）。
const EVENT_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbx1175C2QpAlF39IOHaiBsNmAlGByl0Bd89LrDbUx95i11-PqpamSw9XgyfAMQuVo5o/exec';
const EVENT_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=1766766894&single=true&output=csv';
const EVENT_HEADERS = ['活動ID','日期','集合時間','活動名稱','聯絡人','備註','狀態','隊伍位置JSON','建立時間'];
const FC_TIME_ZONE = 'Asia/Taipei';
const CALENDAR_WEEKS_BEFORE = 1;
const CALENDAR_WEEKS_AFTER = 1;
const CALENDAR_PAGE_DAYS = (CALENDAR_WEEKS_BEFORE + 1 + CALENDAR_WEEKS_AFTER) * 7;
const CALENDAR_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const FETCH_TIMEOUT_MS = 12000;
// RL 不維護獨立名冊；表單及試算表的編輯權限由管理者個別配置。
const ROLE_TYPES = [
  { name: '坦克', className: 'tank' },
  { name: '治療', className: 'healer' },
  { name: '近戰輸出', className: 'melee' },
  { name: '遠敏', className: 'ranged' },
  { name: '魔法輸出', className: 'caster' }
];
// 設成新工作表的發布 CSV 網址後，網站即讀取 Google 試算表。
const GUIDE_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=1774932896&single=true&output=csv';
const GUIDE_TEMPLATE_URL = 'guides.csv';
// 完成 Apps Script 部署後，貼上以 /exec 結尾的網址。空白時不開放寫入。
const RL_WRITEBACK_URL = 'https://script.google.com/macros/s/AKfycbxk9IsmApLJMDaIWk3kaX2eqMtzgxarR7bx7HkpKfMOw-weByVBjwZ6S3_xyKN-/exec';
const ROSTER_COLUMN_NAMES = ['MT', 'ST', 'H1', 'H2', 'D1', 'D2', 'D3', 'D4'];
const RAID_MANUAL_STATES = new Map([
  ['招募中',{className:'recruiting',prefix:'🔥 '}],
  ['野團招募中',{className:'pf-recruiting',prefix:'🔎 '}],
  ['已成團',{className:'formed',prefix:'✅ '}],
  ['已排程',{className:'',prefix:'📅 '}],
  ['待定',{className:'',prefix:'🕓 '}],
  ['暫停',{className:'cancelled',prefix:'⏸️ '}],
  ['取消',{className:'cancelled',prefix:'⏸️ '}]
]);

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
function parseCSV(input, trimCells = true) {
  const text = String(input).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', state = 'plain';
  const pushCell = () => { row.push(trimCells ? cell.trim() : cell); cell = ''; state = 'plain'; };
  const pushRow = () => { pushCell(); if (row.some(v => v.trim() !== '')) rows.push(row); row = []; };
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
async function fetchCSV(url, minColumns, options = {}) {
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
    const rows = parseCSV(body, options.trimCells !== false);
    if (!rows.length || rows[0].length < minColumns) throw new Error('CSV 表頭不足或試算表未發布');
    return options.keepHeader ? rows : rows.slice(1);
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
function classifyRaidStatus(status, party, manualStatus) {
  // RL 明確選的狀態優先於任何備註與人數；未指定或自動時沿用原規則。
  if (RAID_MANUAL_STATES.has(manualStatus)) return RAID_MANUAL_STATES.get(manualStatus);
  const text = String(status || '');
  if (/取消|延期|延後|暫停|停止|不出團|無法成團|不成團/.test(text)) return { className: 'cancelled', prefix: '⏸️ ' };
  // 已有實際編成時，以八個位置的缺額為準，不受「已排程」或舊招募備註影響。
  // 取消／暫停優先；舊排程尚未有任何編成資料時保留原本備註判斷。
  if (Array.isArray(party) && party.length === ROSTER_COLUMN_NAMES.length && party.some(Boolean)) {
    return party.every(Boolean) ? { className: 'formed', prefix: '✅ ' } : { className: 'recruiting', prefix: '🔥 ' };
  }
  if (/缺|未滿|不滿|未成團|未滿團|招募|候補未滿/.test(text)) return { className: 'recruiting', prefix: '🔥 ' };
  if (/^(滿|滿員|滿團|已滿|已滿團|已滿員)$/.test(text.trim()) || /已成團|成團|正常出團|^正常$/.test(text)) return { className: 'formed', prefix: '✅ ' };
  return { className: '', prefix: '' };
}
function parseRaidRows(rows, header = []) {
  // 僅辨識完整且不重複的八個位置欄位；舊排程維持完全相容。
  const columns = ROSTER_COLUMN_NAMES.map(slot => header.indexOf(slot));
  const hasRoster = columns.every((index, i) => index >= 5 && header.lastIndexOf(ROSTER_COLUMN_NAMES[i]) === index);
  const statusColumn=header.indexOf('出團狀態');
  const hasStatus=statusColumn>=5&&header.lastIndexOf('出團狀態')===statusColumn;
  const raids = [];
  let skipped = 0;
  for (const row of rows) {
    const date = normalizeDate(row[0]);
    if (!date || !row[2]) { skipped++; continue; }
    const manualStatus=hasStatus?String(row[statusColumn]||'').trim():'';
    const isManual=RAID_MANUAL_STATES.has(manualStatus);
    const raid = { date, time: formatTime(row[1]), dungeon: row[2], missing: row[3] || (isManual?'':'招募中'), rl: row[4] || '未指定' };
    if(isManual)raid.manualStatus=manualStatus;
    if (hasRoster) {
      const members = columns.map(index => String(row[index] || '').trim());
      if (members.some(Boolean)) { raid.party = members; if (!row[3]) raid.missing = ''; }
    }
    raids.push(raid);
  }
  raids.sort((a, b) => a.date.localeCompare(b.date) || timeSortValue(a.time).localeCompare(timeSortValue(b.time)));
  return { raids, skipped };
}

// 【自助揪團】公開 CSV 只包含活動和遊戲角色名稱，不包含密碼或登入憑證。
function eventPageUrl(params = {}, base = EVENT_WEBAPP_URL) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(base)) return '';
  const query = new URLSearchParams(params).toString();
  return base + (query ? '?' + query : '');
}
function parseEventRows(rows) {
  const header=rows[0]||[];
  if(!EVENT_HEADERS.every((name,i)=>header[i]===name))throw new Error('自助揪團表頭不符');
  const raids=[],used=new Set();let skipped=0;
  for(const row of rows.slice(1)){
    try {
      const [id,rawDate,time,title,contact,note,status,rawSlots]=row;
      const date=normalizeDate(rawDate);
      if(!/^[0-9a-f-]{36}$/i.test(id)||used.has(id)||!date||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!title||!contact||!['自動','取消'].includes(status))throw Error('bad event');
      const slots=JSON.parse(rawSlots);
      if(!Array.isArray(slots)||slots.length<1||slots.length>24||!slots.every((s,i)=>s&&s.id==='slot-'+(i+1)&&typeof s.label==='string'&&s.label&&typeof s.member==='string'&&typeof s.custom==='string'&&['坦克','治療','近戰輸出','遠敏','魔法輸出','輸出','不限','自訂'].includes(s.role)))throw Error('bad slots');
      const members=slots.map(s=>s.member).filter(Boolean);
      if(new Set(members).size!==members.length)throw Error('duplicate member');
      used.add(id);raids.push({eventId:id,date,time,dungeon:title,missing:note||'',rl:contact,slots,manualStatus:status==='取消'?'取消':''});
    }catch(_){skipped++;}
  }
  return {raids,skipped};
}
function raidStatus(raid){
  if(raid.slots){
    if(raid.manualStatus==='取消')return {className:'cancelled',prefix:'⏸️ '};
    return raid.slots.every(s=>s.member)?{className:'formed',prefix:'✅ '}:{className:'recruiting',prefix:'🔥 '};
  }
  return classifyRaidStatus(raid.missing,raid.party,raid.manualStatus);
}
// 取消僅從首頁行事曆隱藏；保留原始試算表、RL 編輯與活動管理紀錄。
function isCancelledCalendarRaid(raid){
  // 自助活動狀態及 RL 手動狀態優先，避免已重新開團但舊備註仍寫「取消」時被誤隱藏。
  if(raid.slots || RAID_MANUAL_STATES.has(raid.manualStatus))return raid.manualStatus==='取消';
  return /取消|不出團/.test(String(raid.missing||''));
}
function taipeiClock(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:FC_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const v=k=>parts.find(p=>p.type===k).value;
  return {date:v('year')+'-'+v('month')+'-'+v('day'),time:v('hour')+':'+v('minute')};
}
function expiredRaid(raid,now=new Date()){
  const clock=taipeiClock(now);
  return raid.date<clock.date||(raid.date===clock.date&&timeSortValue(raid.time)!=='99:99'&&raid.time<=clock.time);
}
function foldExpiredRaids(raids,now=new Date()){
  if(raids.length<=3)return {visible:raids,folded:[]};
  const visible=[],folded=[];
  for(const raid of raids){
    const status=raidStatus(raid).className;
    const unformed=status==='recruiting'||status==='pf-recruiting'||(status!=='formed'&&status!=='cancelled'&&Array.isArray(raid.party)&&raid.party.some(x=>!x));
    (unformed&&expiredRaid(raid,now)?folded:visible).push(raid);
  }
  return {visible,folded};
}

// 【行事曆】每期固定三週、星期日開始、星期六結束。
function calendarPageRange(anchor, pageIndex = 0) {
  const shift = pageIndex * CALENDAR_PAGE_DAYS;
  const start = offsetDay(anchor, -anchor.getUTCDay() - CALENDAR_WEEKS_BEFORE * 7 + shift);
  return { start, end: offsetDay(start, CALENDAR_PAGE_DAYS - 1), days: CALENDAR_PAGE_DAYS };
}

function renderCalendarRaid(raid,now=new Date()){
  const status=raidStatus(raid);
  const item=createEl('div',`raid-item ${status.className}`.trim());
  const label=raid.manualStatus||({
    formed:'已成團',recruiting:'招募中','pf-recruiting':'野團招募中',cancelled:'暫停'
  }[status.className]||'已排程');
  const topline=createEl('div','raid-topline');
  topline.append(createEl('span','raid-time',raid.time||'時間待定'));
  topline.append(createEl('span','raid-status',`${status.prefix}${label}`));
  item.append(topline,createEl('span','raid-title',raid.dungeon));

  // 聯絡人、備註分行，避免長字串被一整段資訊擠成數行。
  const contact=createEl('div','raid-meta');
  contact.append(createEl('span','raid-contact-label',raid.eventId?'聯絡人：':'RL：'),createEl('span','raid-contact-name',raid.rl));
  item.append(contact);
  const note=raid.missing!==label?raid.missing:'';
  // 自助揪團的備註放進編成明細；原 RL 的缺額／備註維持直接可見。
  if(note&&!raid.slots)item.append(createEl('p','raid-note',note));

  if(raid.slots||raid.party){
    const slots=raid.slots||raid.party.map((member,i)=>({label:ROSTER_COLUMN_NAMES[i],member}));
    const count=slots.filter(s=>s.member).length;
    const footer=createEl('div','raid-footer');
    const details=createEl('details','raid-party');
    const summaryClass=status.className==='formed'?'raid-party-full':status.className==='recruiting'?'raid-party-open':status.className==='pf-recruiting'?'raid-party-pf':'';
    details.append(createEl('summary',summaryClass,`編成 ${count}/${slots.length} 人`));
    if(raid.slots&&note)details.append(createEl('p','raid-detail-note',`備註：${note}`));
    if(count<slots.length)details.append(createEl('p','raid-detail-note',`缺 ${slots.length-count} 人`));
    const list=createEl('ul','raid-party-list');
    for(const slot of slots){
      const role=slot.role?`（${slot.role==='自訂'?slot.custom:slot.role}）`:'';
      list.append(createEl('li','',`${slot.label}：${slot.member||'招募中'}${role}`));
    }
    details.append(list);footer.append(details);
    if(raid.slots){
      const href=eventPageUrl({id:raid.eventId});
      if(href){
        const link=createEl('a','event-calendar-link',expiredRaid(raid,now)||status.className==='cancelled'?'查看活動':'報名');
        link.href=href;link.setAttribute('aria-label',`${link.textContent==='報名'?'查看／報名':'查看活動'}：${raid.dungeon}`);footer.append(link);
      }
    }
    item.append(footer);
  }
  return item;
}
function renderCalendarUI(raids, today = todayInFCZone(), anchor = today, pageIndex = 0, now = new Date()) {
  const grid = byId('calendar-grid');
  const todayStr = dayKey(today);
  const { start, end, days } = calendarPageRange(anchor, pageIndex);
  byId('date-range-label').textContent = `${dayKey(start)} ~ ${dayKey(end)}（台灣時間）`;
  const raidsByDate = new Map();
  for (const raid of raids) {
    if (isCancelledCalendarRaid(raid)) continue;
    if (!raidsByDate.has(raid.date)) raidsByDate.set(raid.date, []);
    raidsByDate.get(raid.date).push(raid);
  }
  const frag=document.createDocumentFragment();
  CALENDAR_WEEKDAYS.forEach(weekday=>{
    const label=createEl('div','cal-weekday',weekday);label.setAttribute('aria-label',`星期${weekday}`);frag.append(label);
  });
  let visibleRaids=0;
  for(let i=0;i<days;i++){
    const date=offsetDay(start,i),key=dayKey(date),isToday=key===todayStr;
    const dayBox=createEl('div',isToday?'cal-day today':'cal-day');dayBox.dataset.date=key;dayBox.dataset.weekday=String(date.getUTCDay());
    const header=createEl('div','cal-date');
    const dateLabel=createEl('span','cal-date-label',`${date.getUTCMonth()+1}/${date.getUTCDate()}`);
    dateLabel.setAttribute('aria-label',`${key} 星期${CALENDAR_WEEKDAYS[date.getUTCDay()]}`);
    header.append(dateLabel);
    if(isToday)header.append(createEl('span','cal-today-label','今天'));
    const href=eventPageUrl({date:key});
    if(href&&key>=todayStr){const add=createEl('a','event-day-add','＋');add.href=href;add.setAttribute('aria-label',`在 ${key} 新增活動`);header.append(add);}
    dayBox.append(header);
    const dayRaids=raidsByDate.get(key)||[],{visible,folded}=foldExpiredRaids(dayRaids,now);
    visibleRaids+=dayRaids.length;
    visible.forEach(raid=>dayBox.append(renderCalendarRaid(raid,now)));
    if(folded.length){const details=createEl('details','expired-raids');details.append(createEl('summary','',`另有 ${folded.length} 筆過期未成團活動`));folded.forEach(raid=>details.append(renderCalendarRaid(raid,now)));dayBox.append(details);}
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
  const { raids, skipped, eventWarning } = calendarData;
  const count = renderCalendarUI(raids, todayInFCZone(), calendarAnchor, calendarPageIndex);
  setStatus(byId('calendar-status'), `${count ? `此期間共 ${count} 筆出團排程。` : '此期間尚無出團排程。'}${skipped ? ` ${skipped} 筆格式不完整的資料未顯示。` : ''}${eventWarning ? ' '+eventWarning : ''}`);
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
  if(byId('calendar-refresh')){byId('calendar-refresh').hidden=false;byId('calendar-refresh').disabled=true;}
  calendarData = null;
  setCalendarNavigationAvailability(false);
  byId('date-range-label').textContent = '';
  grid.setAttribute('aria-busy', 'true');
  setStatus(status, '正在載入出團排程…');
  grid.replaceChildren();
  try {
    const [header, ...rows] = await fetchCSV(RAID_CSV_URL, 5, {keepHeader:true});
    const { raids, skipped } = parseRaidRows(rows, header);
    if (!raids.length && skipped) throw new Error('排程資料格式無法辨識');
    let combined=raids.slice(),totalSkipped=skipped,eventWarning='';
    if(EVENT_CSV_URL.trim()){
      try{
        const result=parseEventRows(await fetchCSV(EVENT_CSV_URL,EVENT_HEADERS.length,{keepHeader:true}));
        combined=combined.concat(result.raids);totalSkipped+=result.skipped;
      }catch(error){eventWarning='自助揪團資料暫時無法讀取。';console.warn(error.message);}
    }
    combined.sort((a,b)=>a.date.localeCompare(b.date)||timeSortValue(a.time).localeCompare(timeSortValue(b.time)));
    calendarData = { raids:combined, skipped:totalSkipped,eventWarning };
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
    if(byId('calendar-refresh'))byId('calendar-refresh').hidden=true;
    console.warn('出團排程讀取失敗：', error.message);
  } finally {
    grid.setAttribute('aria-busy', 'false');
    if(byId('calendar-refresh'))byId('calendar-refresh').disabled=false;
  }
}

// 【成員名冊】Map 避免特殊名稱變更物件原型。
// 表單的正式選項「遠敏輸出」與網站的簡稱「遠敏」統一為同一職能。
// 在名冊入口正規化，統計、篩選、編成資格及 DD 優先順位共用結果。
const MEMBER_ROLE_ALIASES = new Map([['遠敏輸出', '遠敏']]);
function normalizeMemberRole(value) {
  const role = String(value).normalize('NFKC').trim();
  return MEMBER_ROLE_ALIASES.get(role) || role;
}
function parseMemberRows(rows) {
  const members = new Map();
  let skipped = 0;
  for (const row of rows) {
    const name = row[1];
    const roles = [...new Set(String(row[2] || '').split(/[,，、]/).map(normalizeMemberRole).filter(Boolean))];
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

// 【RL 組隊】本機草稿；由已登入的 RL 在 Apps Script 確認頁寫入，不修改出團時間。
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
  const suffix = partyStorageAvailable ? '（目前修改的是本機草稿，尚未寫回試算表。）' : '（瀏覽器無法儲存草稿，重整後可能遺失。）';
  setStatus(byId('party-status'), `${message}${suffix}`, error);
}
function buildRlWritebackUrl(draft, deployment = RL_WRITEBACK_URL) {
  // 僅接受 Google 正式部署網址；草稿以 URL fragment 傳遞，不需要公開寫入 API。
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(deployment)) return '';
  const assignments = ROSTER_COLUMN_NAMES.map(slot => String(draft.assignments[slot] || ''));
  // 空草稿仍可開啟確認頁，只修改既有場次狀態及備註。
  return deployment + '#' + encodeURIComponent(JSON.stringify({raid: draft.raid, assignments}));
}
function renderRlWriteback() {
  const button = byId('party-publish'), message = byId('party-publish-hint');
  if (!button || !message) return;
  const configured = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(RL_WRITEBACK_URL);
  button.disabled = !configured || rosterMembers === null || !buildRlWritebackUrl(partyDraft);
  message.textContent = configured
    ? '將開啟 Google 授權確認頁。可更新名單、狀態與備註，或新增出團場次；確認後才寫入試算表。'
    : '尚未設定 Apps Script 部署網址，目前仍可正常編成及複製訊息。';
}
function renderPartySummary() {
  renderRlWriteback();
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
  byId('party-publish')?.addEventListener('click', () => {
    if (rosterMembers === null) return;
    const url = buildRlWritebackUrl(partyDraft);
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
    setStatus(byId('party-status'), '請在新分頁確認場次與編成。只有 Google 確認頁顯示成功才表示已寫入。若未開啟，請允許彈出視窗。');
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

// 【副本攻略與巨集】以 Google 已發布 CSV 作為資料來源，兩個頁籤共用副本選取。
const GUIDE_REQUIRED_HEADERS = ['分類','副本名稱','階段','類型','標題','內容'];
const GUIDE_TYPES = ['圖片','巨集','說明'];
function safeGuideImageSource(value) {
  const src = String(value || '').trim();
  if (!src || /[\u0000-\u001f\\]/.test(src)) return '';
  // 只允許站內相對路徑或 HTTPS 直連圖片；不接受協定相對或執行型 URL。
  if (/^https:\/\//i.test(src)) {
    try {
      const url = new URL(src);
      return url.protocol === 'https:' && url.hostname ? src : '';
    } catch { return ''; }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#') || src.startsWith('?')) return '';
  return src;
}
function normalizeGuideHeader(value) {
  const header = String(value).trim();
  // 允許工作表在內容欄表頭附上填寫提示（半形或全形括號）。
  if (/^內容\s*[（(].*[）)]$/.test(header)) return '內容';
  return header;
}
function parseGuideRows(rows) {
  const headers = (rows[0] || []).map(normalizeGuideHeader);
  for (const name of GUIDE_REQUIRED_HEADERS) {
    if (headers.filter(header => header === name).length !== 1) throw new Error(`攻略試算表缺少或重複「${name}」欄位`);
  }
  const column = new Map(headers.map((header, index) => [header,index]));
  const guides = new Map();
  let skipped = 0;
  for (const [index, row] of rows.slice(1).entries()) {
    const field = name => String(row[column.get(name)] ?? '');
    const category = field('分類').trim() || '未分類';
    const title = field('副本名稱').trim();
    const phase = field('階段').trim() || '通用';
    const type = field('類型').trim();
    const entryTitle = field('標題').trim() || type;
    const original = field('內容').replace(/\r\n?/g, '\n');
    const content = type === '圖片' ? safeGuideImageSource(original) : original;
    const note = field('備註').trim();
    const rawOrder = field('排序').trim();
    const n = rawOrder ? Number(rawOrder) : Infinity;
    const order = Number.isFinite(n) ? n : Infinity;
    if (!title || !GUIDE_TYPES.includes(type) || !content.trim()) { skipped++; continue; }
    const key = JSON.stringify([category,title]);
    if (!guides.has(key)) guides.set(key,{id:key,category,title,phases:new Map()});
    const guide = guides.get(key);
    if (!guide.phases.has(phase)) guide.phases.set(phase,{title:phase,entries:[]});
    guide.phases.get(phase).entries.push({type,title:entryTitle,content,note,order,index});
  }
  const entries = [...guides.values()].map(guide=>({...guide,phases:[...guide.phases.values()].map(phase=>({...phase,entries:phase.entries.sort((a,b)=>a.order-b.order||a.index-b.index)}))}));
  return {guides:entries,skipped};
}
function guideTabPhases(guide, type) {
  const accepted = type === 'macros' ? ['巨集'] : ['圖片','說明'];
  return (guide?.phases || []).map(phase=>({...phase,entries:phase.entries.filter(entry=>accepted.includes(entry.type))})).filter(phase=>phase.entries.length);
}
function makeOption(label, value) {
  const option=createEl('option','',label);
  option.value=value;
  return option;
}
let guideCatalog = null;
let activeGuideTab = 'images';
let guideControlsReady = false;
function setGuideTabs(type) {
  activeGuideTab = type === 'macros' ? 'macros' : 'images';
  for(const name of ['images','macros']){
    const button=byId(`guide-tab-${name}`);
    const active=activeGuideTab===name;
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
  }
  byId('guide-viewer').setAttribute('aria-labelledby',`guide-tab-${activeGuideTab}`);
}
function setGuideAvailability(ready) {
  for(const id of ['guide-category','raid-select','guide-tab-images','guide-tab-macros'])byId(id).disabled=!ready;
}
function renderGuideOptions(wantedId='') {
  const category=byId('guide-category').value;
  const select=byId('raid-select');
  const guides=(guideCatalog||[]).filter(guide=>!category||guide.category===category);
  const options=guides.map(guide=>makeOption(guide.title,guide.id));
  select.replaceChildren(...(options.length?options:[makeOption('目前沒有可用副本','')]));
  select.value=guides.some(guide=>guide.id===wantedId)?wantedId:guides[0]?.id||'';
  select.disabled=!guides.length;
  renderGuide();
}
async function initGuides() {
  const status=byId('guide-status'), viewer=byId('guide-viewer'), reload=byId('guide-reload');
  const previousId=byId('raid-select').value,previousCategory=byId('guide-category').value;
  if(!guideControlsReady){
    guideControlsReady=true;
    byId('guide-category').addEventListener('change',()=>renderGuideOptions(byId('raid-select').value));
    byId('raid-select').addEventListener('change',renderGuide);
    reload.addEventListener('click',initGuides);
    for(const name of ['images','macros']){
      const button=byId(`guide-tab-${name}`);
      button.addEventListener('click',()=>{setGuideTabs(name);renderGuide();});
      button.addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        const next=event.key==='Home'?'images':event.key==='End'?'macros':name==='images'?'macros':'images';
        setGuideTabs(next);renderGuide();byId(`guide-tab-${next}`).focus();
      });
    }
  }
  guideCatalog=null;
  viewer.setAttribute('aria-busy','true');
  reload.disabled=true;
  setGuideAvailability(false);
  setStatus(status,'正在載入攻略資料…');
  viewer.replaceChildren();
  try{
    const configured=Boolean(GUIDE_CSV_URL.trim());
    const rows=await fetchCSV(configured?GUIDE_CSV_URL:GUIDE_TEMPLATE_URL,6,{keepHeader:true,trimCells:false});
    const {guides,skipped}=parseGuideRows(rows);
    if(!guides.length&&skipped)throw new Error('攻略資料列無法辨識');
    guideCatalog=guides;
    const categories=[...new Set(guides.map(guide=>guide.category))];
    const category=byId('guide-category');
    category.replaceChildren(makeOption('全部類型',''),...categories.map(name=>makeOption(name,name)));
    category.value=categories.includes(previousCategory)?previousCategory:'';
    setGuideAvailability(guides.length>0);
    setGuideTabs(activeGuideTab);
    renderGuideOptions(previousId);
    const sourceNotice=configured?'':'尚未設定攻略試算表，以下為原有攻略範本。';
    setStatus(status,`${sourceNotice}${guides.length?`共 ${guides.length} 個副本。`:'目前尚無攻略資料。'}${skipped?` ${skipped} 筆格式不完整的資料未顯示。`:''}`);
  }catch(error){
    guideCatalog=null;
    setGuideAvailability(false);
    setStatus(status,'攻略資料讀取失敗，請確認 CSV 發布連結及欄位格式後重試。',true);
    viewer.replaceChildren(createEl('p','section-sub','暫時無法載入攻略圖片與巨集。'));
    console.warn('攻略讀取失敗：',error.message);
  }finally{
    reload.disabled=false;
    viewer.setAttribute('aria-busy','false');
  }
}
// 【攻略圖片檢視器】倍率以原圖尺寸為 100%；長圖可一鍵符合寬度。
const GUIDE_ZOOM_MAX=4;
const GUIDE_ZOOM_STEP=1.25;
function guideFitScale(width,height,viewWidth,viewHeight,widthOnly=false){
  if(!(width>0&&height>0&&viewWidth>0&&viewHeight>0))return 1;
  return Math.min(1,viewWidth/width,widthOnly?Infinity:viewHeight/height);
}
function guideZoomScale(requested,fit){
  return Math.max(fit,Math.min(GUIDE_ZOOM_MAX,Number.isFinite(requested)?requested:fit));
}
function guideZoomLabel(scale){
  const percent=scale*100;
  return (percent<1?Number(percent.toFixed(2)):Math.round(percent))+'%';
}
function guideZoomScroll(scroll,oldStart,oldSize,newStart,newSize,oldAnchor,newAnchor){
  const fraction=oldSize>0?Math.max(0,Math.min(1,(oldAnchor-oldStart)/oldSize)):.5;
  return scroll+newStart+newSize*fraction-newAnchor;
}
function openGuideZoom(entry,trigger){
  const dialog=createEl('dialog','guide-zoom-dialog');
  // 舊瀏覽器不支援 dialog 時，維持原本新分頁開啟圖片的行為。
  if(typeof dialog.showModal!=='function')return false;
  dialog.setAttribute('aria-label',`攻略圖片：${entry.title}`);
  const panel=createEl('div','guide-zoom-panel');
  const toolbar=createEl('div','guide-zoom-toolbar');
  const title=createEl('h2','guide-zoom-title',entry.title);
  const controls=createEl('div','guide-zoom-controls');
  const button=(text,label=text)=>{
    const b=createEl('button','guide-zoom-btn',text);
    b.type='button';b.setAttribute('aria-label',label);return b;
  };
  const minus=button('−','縮小圖片'),plus=button('＋','放大圖片');
  const level=createEl('output','guide-zoom-level','—');
  level.setAttribute('aria-live','polite');
  const fitButton=button('適合視窗'),widthButton=button('適合寬度'),actualButton=button('原始大小');
  const original=createEl('a','guide-zoom-btn guide-zoom-original','原圖 ↗');
  original.href=entry.content;original.target='_blank';original.rel='noopener noreferrer';
  const closeButton=button('關閉 ×','關閉圖片檢視器');
  closeButton.className+=' guide-zoom-close';
  controls.append(minus,level,plus,fitButton,widthButton,actualButton,original);
  toolbar.append(title,controls,closeButton);
  const viewport=createEl('div','guide-zoom-viewport');
  viewport.tabIndex=0;viewport.setAttribute('role','region');viewport.setAttribute('aria-label','可拖曳與縮放的攻略圖片');
  const stage=createEl('div','guide-zoom-stage');
  const image=createEl('img','guide-zoom-image');
  image.alt=entry.title;image.draggable=false;image.decoding='async';image.hidden=true;
  const message=createEl('p','guide-zoom-message','正在載入原圖…');
  message.setAttribute('role','status');
  stage.append(image,message);viewport.append(stage);
  const hint=createEl('p','guide-zoom-hint','滾輪或雙指縮放 · 拖曳移動圖片 · Esc 關閉');
  panel.append(toolbar,viewport,hint);dialog.append(panel);
  let scale=1,mode='fit',ready=false,disposed=false;
  const pointers=new Map();
  const fit=(widthOnly=false)=>guideFitScale(image.naturalWidth,image.naturalHeight,viewport.clientWidth,viewport.clientHeight,widthOnly);
  function syncControls(){
    for(const b of [minus,plus,fitButton,widthButton,actualButton])b.disabled=!ready;
    if(ready){
      minus.disabled=scale<=fit()+1e-8;
      plus.disabled=scale>=GUIDE_ZOOM_MAX-1e-8;
      level.textContent=guideZoomLabel(scale);
    }
    fitButton.setAttribute('aria-pressed',String(mode==='fit'));
    widthButton.setAttribute('aria-pressed',String(mode==='width'));
    actualButton.setAttribute('aria-pressed',String(mode==='actual'));
  }
  function applyScale(next){
    if(!ready)return;
    scale=guideZoomScale(next,fit());
    image.style.width=Math.max(1,image.naturalWidth*scale)+'px';
    image.style.height=Math.max(1,image.naturalHeight*scale)+'px';
  }
  function center(){
    const rect=viewport.getBoundingClientRect();
    return {x:rect.left+viewport.clientWidth/2,y:rect.top+viewport.clientHeight/2};
  }
  function zoomAt(next,from=center(),to=from){
    if(!ready||disposed)return;
    mode='manual';
    const before=image.getBoundingClientRect();
    applyScale(next);
    const after=image.getBoundingClientRect();
    viewport.scrollLeft=guideZoomScroll(viewport.scrollLeft,before.left,before.width,after.left,after.width,from.x,to.x);
    viewport.scrollTop=guideZoomScroll(viewport.scrollTop,before.top,before.height,after.top,after.height,from.y,to.y);
    syncControls();
  }
  function setMode(next){
    if(!ready||disposed)return;
    mode=next;
    const desired=()=>next==='fit'?fit():next==='width'?fit(true):1;
    applyScale(desired());
    // 直向長圖剛出現捲軸時，重新量一次可用寬度。
    applyScale(desired());
    viewport.scrollLeft=0;viewport.scrollTop=0;syncControls();
  }
  function onResize(){
    if(!ready||disposed)return;
    if(mode==='manual')zoomAt(scale);else setMode(mode);
  }
  minus.addEventListener('click',()=>zoomAt(scale/GUIDE_ZOOM_STEP));
  plus.addEventListener('click',()=>zoomAt(scale*GUIDE_ZOOM_STEP));
  fitButton.addEventListener('click',()=>setMode('fit'));
  widthButton.addEventListener('click',()=>setMode('width'));
  actualButton.addEventListener('click',()=>setMode('actual'));
  closeButton.addEventListener('click',()=>dialog.close());
  viewport.addEventListener('wheel',event=>{
    if(!ready)return;
    event.preventDefault();
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
    if(!delta)return;
    zoomAt(scale*Math.exp(-Math.max(-300,Math.min(300,delta))*.0025),{x:event.clientX,y:event.clientY});
  },{passive:false});
  viewport.addEventListener('keydown',event=>{
    if(!ready)return;
    if(['+','=','-','−','0'].includes(event.key)){
      event.preventDefault();
      if(event.key==='0')setMode('fit');else zoomAt(scale*(event.key==='-'||event.key==='−'?1/GUIDE_ZOOM_STEP:GUIDE_ZOOM_STEP));
    }
  });
  const point=event=>({x:event.clientX,y:event.clientY});
  const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  viewport.addEventListener('pointerdown',event=>{
    if(!ready||event.button!==0||pointers.size>=2||!stage.contains(event.target))return;
    event.preventDefault();
    viewport.focus({preventScroll:true});
    pointers.set(event.pointerId,point(event));
    try{viewport.setPointerCapture(event.pointerId);}catch{}
    viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove',event=>{
    if(!pointers.has(event.pointerId))return;
    event.preventDefault();
    const previous=pointers.get(event.pointerId),next=point(event);
    if(pointers.size===1){
      viewport.scrollLeft+=previous.x-next.x;
      viewport.scrollTop+=previous.y-next.y;
    }else{
      const other=[...pointers].find(([id])=>id!==event.pointerId)[1];
      const oldDistance=distance(previous,other),newDistance=distance(next,other);
      if(oldDistance>0&&newDistance>0)zoomAt(scale*newDistance/oldDistance,mid(previous,other),mid(next,other));
    }
    pointers.set(event.pointerId,next);
  });
  const release=event=>{
    pointers.delete(event.pointerId);
    if(!pointers.size)viewport.classList.remove('dragging');
  };
  for(const name of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(name,release);
  function loaded(){
    if(disposed||ready||!image.naturalWidth||!image.naturalHeight)return;
    ready=true;image.hidden=false;message.hidden=true;setMode('fit');
  }
  image.addEventListener('load',loaded);
  image.addEventListener('error',()=>{
    if(disposed)return;
    ready=false;image.hidden=true;message.hidden=false;
    message.textContent='無法載入原圖，請確認圖片路徑或開啟原圖。';level.textContent='—';syncControls();
  });
  dialog.addEventListener('close',()=>{
    disposed=true;pointers.clear();
    window.removeEventListener('resize',onResize);
    document.body.classList.remove('guide-zoom-open');
    dialog.remove();
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
  },{once:true});
  syncControls();
  document.body.append(dialog);
  try{dialog.showModal();}catch{dialog.remove();return false;}
  document.body.classList.add('guide-zoom-open');
  window.addEventListener('resize',onResize);
  closeButton.focus({preventScroll:true});
  image.src=entry.content;
  // 若原圖已快取，不需等待下一次 load。
  if(image.complete&&image.naturalWidth)loaded();
  return true;
}
function renderGuideImage(entry) {
  const figure=createEl('figure','guide-figure');
  const link=createEl('a','guide-image-link');
  link.href=entry.content;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.setAttribute('aria-label',`放大攻略圖片：${entry.title}`);
  link.addEventListener('click',event=>{
    // Ctrl/Cmd/Shift/中鍵或舊瀏覽器保留原始連結行為。
    if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button>0)return;
    if(openGuideZoom(entry,link))event.preventDefault();
  });
  const img=createEl('img');
  img.alt=entry.title;
  img.decoding='async';
  img.addEventListener('error',()=>link.replaceWith(createEl('p','section-sub guide-note status-error','無法載入攻略圖片，請確認圖片網址或檔案路徑。')),{once:true});
  img.src=entry.content;
  link.append(img);
  figure.append(link,createEl('figcaption','guide-caption',entry.title+'（點擊圖片放大）'));
  if(entry.note)figure.append(createEl('p','section-sub guide-note',entry.note));
  return figure;
}
function renderGuideText(entry) {
  const box=createEl('div','guide-text-card');
  box.append(createEl('h4','',entry.title),createEl('p','',entry.content));
  if(entry.note)box.append(createEl('p','section-sub',entry.note));
  return box;
}
function renderGuideMacro(entry) {
  const box=createEl('div','macro-box guide-macro-card');
  const toolbar=createEl('div','macro-toolbar');
  const title=createEl('h4','guide-macro-title',entry.title);
  const lineCount=entry.content.split('\n').length;
  const status=createEl('span','section-sub guide-macro-meta',`${lineCount} 行`);
  status.setAttribute('role','status');
  const copy=createEl('button','copy-btn','複製巨集');
  copy.type='button';
  copy.setAttribute('aria-label',`複製巨集：${entry.title}`);
  const macro=createEl('pre','macro-text',entry.content);
  copy.addEventListener('click',async()=>{
    try{
      if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(entry.content);
      status.textContent='已複製！';
    }catch{
      status.textContent='無法自動複製，請手動選取下方巨集文字。';
    }
  });
  toolbar.append(title,status,copy);
  box.append(toolbar,macro);
  if(entry.note)box.append(createEl('p','section-sub guide-note',entry.note));
  return box;
}
function renderGuide() {
  const viewer=byId('guide-viewer');
  viewer.replaceChildren();
  if(guideCatalog===null)return;
  const selected=guideCatalog.find(guide=>guide.id===byId('raid-select').value);
  if(!selected){viewer.append(createEl('p','section-sub','目前沒有可用攻略。'));return;}
  const phases=guideTabPhases(selected,activeGuideTab);
  if(!phases.length){
    viewer.append(createEl('p','section-sub',activeGuideTab==='macros'?'這個副本尚未提供巨集。':'這個副本尚未提供攻略圖片。'));
    return;
  }
  const frag=document.createDocumentFragment();
  for(const phase of phases){
    const area=createEl('section','guide-phase');
    area.append(createEl('h3','guide-phase-heading',phase.title));
    for(const entry of phase.entries)area.append(entry.type==='圖片'?renderGuideImage(entry):entry.type==='巨集'?renderGuideMacro(entry):renderGuideText(entry));
    frag.append(area);
  }
  viewer.replaceChildren(frag);
}

// 頁面載入後僅初始化該頁實際存在的功能。
if (byId('calendar-grid')) {
  byId('calendar-prev')?.addEventListener('click', () => changeCalendarPage(-1));
  byId('calendar-next')?.addEventListener('click', () => changeCalendarPage(1));
  byId('calendar-today')?.addEventListener('click', resetCalendarPage);
  byId('calendar-retry').addEventListener('click', initCalendar);
  byId('calendar-refresh')?.addEventListener('click', initCalendar);
  const eventLink=byId('event-create');
  if(eventLink){const href=eventPageUrl();eventLink.hidden=!href;if(href)eventLink.href=href;}
  initCalendar();
}
if (byId('stats-bar')) {
  setupFilters();
  initParty();
  byId('roster-retry').addEventListener('click', initRoles);
  initRoles();
}
if (byId('raid-select')) initGuides();
