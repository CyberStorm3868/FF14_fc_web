// ==========================================
// 【設定區】未來你只需要修改這裡的資料即可更新網頁
// ==========================================

function getOffsetDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

// 1. 出團排程資料
const raidSchedule = [
  { date: getOffsetDate(-2), dungeon: "M5S 糖彩狂潮", missing: "滿團 (清CD)", rl: "CyberS" },
  { date: getOffsetDate(0),  dungeon: "M6S 動物園練習", missing: "缺 1補 1遠敏", rl: "CyberS" },
  { date: getOffsetDate(2),  dungeon: "極神坐騎刷刷團", missing: "缺 2DD", rl: "Alice" },
  { date: getOffsetDate(5),  dungeon: "M5S-M6S 週二清CD", missing: "缺 1近戰", rl: "CyberS" },
  { date: getOffsetDate(8),  dungeon: "絕亞歷山大 復健", missing: "滿團", rl: "Bob" }
];

// 2. 成員職能調查資料
// ==========================================
// 【2. 成員職能調查 - 串接 Google 試算表 CSV】
// ==========================================
const SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQVzfVyHZ8YuGepWrVd4qzEyMyanmTE5fceTfAPysH2lcfYpYrjnlyLWqwLHARgurUHY7mOCzPlg0fC/pub?output=csv" + "&t=" + new Date().getTime();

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

function loadAndRenderRoles() {
  const statsBar = document.getElementById('stats-bar');
  const memberList = document.getElementById('member-list');
  memberList.textContent = '正在載入最新職能資料...';

  fetch(SHEET_CSV_URL)
    .then(function(res) { return res.text(); })
    .then(function(csvText) {
      const rows = parseCSV(csvText);
      const memberMap = {};

      // 從第 1 列開始讀取 (跳過第 0 列的標題列)
      for (let i = 1; i < rows.length; i++) {
        const name = rows[i][1];     // B欄：遊戲角色 ID
        const rolesStr = rows[i][2]; // C欄：可出戰職能 (多選會以逗號分隔)
        if (!name || !rolesStr) continue;

        const rolesArr = rolesStr.split(',').map(function(s) { return s.trim(); });
        // 以遊戲 ID 為鍵值，若同一人重複填寫，後面的新資料會自動覆蓋舊資料
        memberMap[name] = { name: name, roles: rolesArr };
      }

      const memberRolesData = Object.values(memberMap);
      renderRoleUI(memberRolesData);
    })
    .catch(function() {
      memberList.textContent = '無法讀取試算表資料，請確認 CSV 網址是否已發佈到網路。';
    });
}

function renderRoleUI(memberRolesData) {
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
    const count = memberRolesData.filter(function(m) { return m.roles.indexOf(rt.name) !== -1; }).length;
    const box = createEl('div', 'stat-box');
    const label = createEl('span', '', rt.name);
    label.style.color = 'var(--' + rt.class + ')';
    label.style.fontWeight = '500';
    label.style.fontSize = '0.9rem';
    box.appendChild(label);
    box.appendChild(createEl('span', 'stat-count', count));
    statsBar.appendChild(box);
  });

  const memberList = document.getElementById('member-list');
  memberList.innerHTML = '';
  if (memberRolesData.length === 0) {
    memberList.textContent = '目前尚無成員登記資料，點擊右上角按鈕搶先登記！';
    return;
  }

  memberRolesData.forEach(function(m) {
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

// 3. 懶人一圖流與巨集資料庫
const raidGuides = [
  {
    id: "m5s",
    title: "M5S 糖彩狂潮 - 懶人站位圖",
    image: "https://placehold.co",
    macro: "/p 【M5S 基本散開】\n/p    MT      ST\n/p D1    BOSS    D2\n/p    H1      H2\n/p D3            D4"
  },
  {
    id: "m6s",
    title: "M6S 動物園階段 - 減傷與拉怪站位",
    image: "https://placehold.co",
    macro: "/p 【M6S 動物園分配】\n/p W1: MT接大怪 / ST拉小怪\n/p 死刑注意開大減傷"
  },
  {
    id: "tea",
    title: "絕亞歷山大 - P1-P4 懶人速查",
    image: "https://placehold.co",
    macro: "/p 【絕亞 P1 站位】\n/p 12點 MT組 / 6點 ST組"
  }
];

// ==========================================
// 【程式邏輯區】自動計算日期與渲染畫面，無需修改
// ==========================================

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderCalendar() {
  const grid = document.getElementById('calendar-grid');
  const today = new Date();
  const todayStr = getOffsetDate(0);
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const startOffset = -7;
  const endOffset = 13;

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

    const dayRaids = raidSchedule.filter(function(r) { return r.date === dateStr; });
    dayRaids.forEach(function(r) {
      const raidItem = createEl('div', 'raid-item');
      raidItem.appendChild(createEl('span', 'raid-title', r.dungeon));
      raidItem.appendChild(createEl('span', 'raid-meta', r.missing + ' · RL: ' + r.rl));
      dayBox.appendChild(raidItem);
    });

    grid.appendChild(dayBox);
  }
}

function renderRoles() {
  const roleTypes = [
    { name: "坦克", class: "tank" },
    { name: "治療", class: "healer" },
    { name: "近戰輸出", class: "melee" },
    { name: "遠敏", class: "ranged" },
    { name: "魔法輸出", class: "caster" }
  ];

  const statsBar = document.getElementById('stats-bar');
  roleTypes.forEach(function(rt) {
    const count = memberRolesData.filter(function(m) { return m.roles.indexOf(rt.name) !== -1; }).length;
    const box = createEl('div', 'stat-box');
    const label = createEl('span', '', rt.name);
    label.style.color = 'var(--' + rt.class + ')';
    label.style.fontWeight = '500';
    label.style.fontSize = '0.9rem';
    box.appendChild(label);
    box.appendChild(createEl('span', 'stat-count', count));
    statsBar.appendChild(box);
  });

  const memberList = document.getElementById('member-list');
  memberRolesData.forEach(function(m) {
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

function initGuides() {
  const select = document.getElementById('raid-select');
  raidGuides.forEach(function(g, index) {
    const opt = createEl('option', '', g.title);
    opt.value = index;
    select.appendChild(opt);
  });
  renderGuide();
}

function renderGuide() {
  const index = document.getElementById('raid-select').value;
  const guide = raidGuides[index];
  const viewer = document.getElementById('guide-viewer');
  viewer.innerHTML = '';

  const img = createEl('img');
  img.src = guide.image;
  img.alt = guide.title;
  viewer.appendChild(img);

  const macroBox = createEl('div', 'macro-box');
  const copyBtn = createEl('button', 'copy-btn', '複製巨集');
  copyBtn.onclick = copyMacro;
  const macroText = createEl('span', '', guide.macro);
  macroText.id = 'macro-text';

  macroBox.appendChild(copyBtn);
  macroBox.appendChild(macroText);
  viewer.appendChild(macroBox);
}

function copyMacro() {
  const text = document.getElementById('macro-text').textContent;
  navigator.clipboard.writeText(text).then(function() {
    const btn = document.querySelector('.copy-btn');
    btn.textContent = '已複製！';
    setTimeout(function() { btn.textContent = '複製巨集'; }, 1500);
  });
}

if (document.getElementById('calendar-grid')) {
  loadAndRenderCalendar(); // 若你尚未串接試算表排程，這裡維持 renderCalendar();
}
if (document.getElementById('stats-bar')) {
  loadAndRenderRoles();
}
if (document.getElementById('raid-select')) {
  initGuides();
}
