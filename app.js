// ==========================================
// 【設定區】資料與網址設定
// ==========================================

// 1. 成員職能試算表 CSV 網址
const SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=910884964&single=true&output=csv";

// 2. 出團排程試算表 CSV 網址
const RAID_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?gid=226490453&single=true&output=csv";

function getOffsetDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

// 預設出團排程 (備用資料)
const defaultRaidSchedule = [
  { date: getOffsetDate(0), time: "21:00", dungeon: "M6S 動物園練習", missing: "缺 1補 1遠敏", rl: "CyberS" }
];

// 3. 懶人一圖流與巨集資料庫
const raidGuides = [
  {
    id: "U_TWoS",
    title: "幻青龍塔位圖",
    image: "Unreal_The Wreath of Snakes_pos.png",
    macro: "/p 【升龍踩塔（北A基準）】】\n/p 　MT/D1　　　ST/D2\n/p 　(左上)　▲　(右上)\n/p 　　　　 中心\n/p 　(左下)　　　(右下)\n/p 　H1/D3　　　H2/D4\n/p ※無點名踩塔，有黃圈點名閃開塔範圍"
  },
  {
    id: "m6s",
    title: "M6S 動物園階段 - 減傷與拉怪站位",
    image: "https://placehold.co",
    macro: "/p 【M6S 動物園分配】\n/p W1: MT接大怪 / ST拉小怪\n/p 死刑注意開大減傷"
  }
];

// ==========================================
// 【程式邏輯區】以下無需修改
// ==========================================

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      inQuotes = !inQuotes;
    } else if (c === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = "";
    } else if ((c === '\n' || c === '\r') && !inQuotes) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(function(item) { return item !== ""; })) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

function normalizeDate(dateStr) {
  if (!dateStr) return "";
  const pureDate = dateStr.trim().split(/\s+/)[0];
  const parts = pureDate.split(/[-/]/);
  if (parts.length !== 3) return pureDate;
  return parts[0] + '-' + String(parts[1]).padStart(2, '0') + '-' + String(parts[2]).padStart(2, '0');
}

function formatTime(timeStr) {
  if (!timeStr) return "";
  const s = timeStr.trim();
  const match = s.match(/^(上午|下午)\s*(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (match) {
    let hour = parseInt(match[2], 10);
    if (match[1] === "下午" && hour < 12) hour += 12;
    if (match[1] === "上午" && hour === 12) hour = 0;
    return String(hour).padStart(2, '0') + ':' + match[3];
  }
  return s;
}

// 模組 A：行事曆 (含狀態變色與圖示)
function initCalendar() {
  if (!RAID_CSV_URL || RAID_CSV_URL.indexOf("http") !== 0) {
    renderCalendarUI(defaultRaidSchedule);
    return;
  }
  fetch(RAID_CSV_URL + "&t=" + new Date().getTime())
    .then(function(res) { return res.text(); })
    .then(function(csvText) {
      const rows = parseCSV(csvText);
      const list = [];
      for (let i = 1; i < rows.length; i++) {
        if (!rows[i][0] || !rows[i][2]) continue;
        list.push({
          date: normalizeDate(rows[i][0]),
          time: formatTime(rows[i][1]),
          dungeon: rows[i][2],
          missing: rows[i][3] || "招募中",
          rl: rows[i][4] || "未指定"
        });
      }
      renderCalendarUI(list);
    })
    .catch(function() { renderCalendarUI(defaultRaidSchedule); });
}

function renderCalendarUI(raidSchedule) {
  const grid = document.getElementById('calendar-grid');
  grid.innerHTML = '';
  const today = new Date();
  const todayStr = getOffsetDate(0);
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const startOffset = -7, endOffset = 13;

  const startDate = new Date();
  startDate.setDate(today.getDate() + startOffset);
  const endDate = new Date();
  endDate.setDate(today.getDate() + endOffset);

  const label = (startDate.getMonth() + 1) + '/' + startDate.getDate() + ' ~ ' + (endDate.getMonth() + 1) + '/' + endDate.getDate();
  document.getElementById('date-range-label').textContent = label;

  for (let i = startOffset; i <= endOffset; i++) {
    const current = new Date();
    current.setDate(today.getDate() + i);
    const dateStr = getOffsetDate(i);
    const isToday = (dateStr === todayStr);

    const dayBox = createEl('div', isToday ? 'cal-day today' : 'cal-day');
    const dateHeader = createEl('div', 'cal-date');
    dateHeader.appendChild(createEl('span', '', (current.getMonth() + 1) + '/' + current.getDate() + ' (' + weekdays[current.getDay()] + ')'));
    if (isToday) dateHeader.appendChild(createEl('span', '', '今天'));
    dayBox.appendChild(dateHeader);

    raidSchedule.filter(function(r) { return r.date === dateStr; }).forEach(function(r) {
      const item = createEl('div', 'raid-item');
      const statusText = r.missing || "";
      let prefix = "";

      if (statusText.indexOf("滿") !== -1 || statusText.indexOf("正常") !== -1 || statusText.indexOf("成團") !== -1) {
        item.style.borderLeftColor = "#10b981";
        prefix = "✅ ";
      } else if (statusText.indexOf("缺") !== -1) {
        item.style.borderLeftColor = "#f59e0b";
        prefix = "🔥 ";
      } else if (statusText.indexOf("取消") !== -1 || statusText.indexOf("延") !== -1) {
        item.style.borderLeftColor = "#6b7280";
        item.style.opacity = "0.6";
        prefix = "⏸️ ";
      }

      const titleText = prefix + (r.time ? ('[' + r.time + '] ' + r.dungeon) : r.dungeon);
      item.appendChild(createEl('span', 'raid-title', titleText));
      item.appendChild(createEl('span', 'raid-meta', r.missing + ' · RL: ' + r.rl));
      dayBox.appendChild(item);
    });
    grid.appendChild(dayBox);
  }
}

// 模組 B：職能名冊 (roster.html 專用)
function initRoles() {
  const memberList = document.getElementById('member-list');
  memberList.textContent = '正在載入最新職能資料...';

  fetch(SHEET_CSV_URL + "&t=" + new Date().getTime())
    .then(function(res) { return res.text(); })
    .then(function(csvText) {
      const rows = parseCSV(csvText);
      const memberMap = {};
      for (let i = 1; i < rows.length; i++) {
        const name = rows[i][1];
        const rolesStr = rows[i][2];
        if (!name || !rolesStr) continue;
        memberMap[name] = {
          name: name,
          roles: rolesStr.split(',').map(function(s) { return s.trim(); })
        };
      }
      renderRoleUI(Object.values(memberMap));
    })
    .catch(function() { memberList.textContent = '無法讀取試算表資料。'; });
}

function renderRoleUI(data) {
  const roleTypes = [
    { name: "坦克", class: "tank" },
    { name: "治療", class: "healer" },
    { name: "近戰輸出", class: "melee" },
    { name: "遠敏", class: "ranged" },
    { name: "魔法輸出", class: "caster" }
  ];

  const statsBar = document.getElementById('stats-bar');
  statsBar.innerHTML = '';
  roleTypes.forEach(function(rt) {
    const count = data.filter(function(m) { return m.roles.indexOf(rt.name) !== -1; }).length;
    const box = createEl('div', 'stat-box');
    const label = createEl('span', '', rt.name);
    label.style.color = 'var(--' + rt.class + ')';
    label.style.fontWeight = '500';
    box.appendChild(label);
    box.appendChild(createEl('span', 'stat-count', count));
    statsBar.appendChild(box);
  });

  const memberList = document.getElementById('member-list');
  memberList.innerHTML = '';
  data.forEach(function(m) {
    const card = createEl('div', 'member-card');
    card.appendChild(createEl('div', 'member-name', m.name));
    const tagsDiv = createEl('div', 'role-tags');
    m.roles.forEach(function(r) {
      const typeObj = roleTypes.find(function(rt) { return rt.name === r; });
      tagsDiv.appendChild(createEl('span', 'tag ' + (typeObj ? typeObj.class : ''), r));
    });
    card.appendChild(tagsDiv);
    memberList.appendChild(card);
  });
}

// 模組 C：懶人一圖流
function initGuides() {
  const select = document.getElementById('raid-select');
  raidGuides.forEach(function(g, idx) {
    const opt = createEl('option', '', g.title);
    opt.value = idx;
    select.appendChild(opt);
  });
  renderGuide();
}

function renderGuide() {
  const guide = raidGuides[document.getElementById('raid-select').value];
  const viewer = document.getElementById('guide-viewer');
  viewer.innerHTML = '';

  // 支援讀取多張圖片陣列
  const imgList = guide.images || (guide.image ? [guide.image] : []);
  imgList.forEach(function(src) {
    const img = createEl('img');
    img.src = src;
    viewer.appendChild(img);
  });

  if (guide.macro) {
    const macroBox = createEl('div', 'macro-box');
    const copyBtn = createEl('button', 'copy-btn', '複製巨集');
    copyBtn.onclick = function() {
      navigator.clipboard.writeText(guide.macro).then(function() {
        copyBtn.textContent = '已複製！';
        setTimeout(function() { copyBtn.textContent = '複製巨集'; }, 1500);
      });
    };
    macroBox.appendChild(copyBtn);
    macroBox.appendChild(createEl('span', '', guide.macro));
    viewer.appendChild(macroBox);
  }
}

// 依頁面自動啟動對應模組
if (document.getElementById('calendar-grid')) initCalendar();
if (document.getElementById('stats-bar')) initRoles();
if (document.getElementById('raid-select')) initGuides();
