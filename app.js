(function () {
  'use strict';

  // Equipe pré-selecionada do Suporte (Item 09: inclui Gabriel O. 597 e Rafael O. 614)
  const SUPPORT_USERS = [
    { id: 517, name: 'Agente 517' },
    { id: 527, name: 'Agente 527' },
    { id: 547, name: 'Agente 547' },
    { id: 550, name: 'Agente 550' },
    { id: 553, name: 'Agente 553' },
    { id: 560, name: 'Agente 560' },
    { id: 572, name: 'Agente 572' },
    { id: 575, name: 'Agente 575' },
    { id: 576, name: 'Agente 576' },
    { id: 580, name: 'Agente 580' },
    { id: 585, name: 'Agente 585' },
    { id: 590, name: 'Agente 590' },
    { id: 597, name: 'Gabriel O.' },
    { id: 614, name: 'Rafael O.' }
  ];

  const DEFAULT_SELECTED_IDS = SUPPORT_USERS.map((u) => u.id);
  const DAYS_PT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  const state = {
    isDemo: window.location.protocol === 'file:',
    hourlyMode: 'sum', // 'sum' | 'avg'
    selectedUsers: new Set(DEFAULT_SELECTED_IDS),
    periodDays: 7,
    sector: 'suporte',
    config: {
      apiUrl: '',
      apiKey: ''
    },
    rawChats: []
  };

  // --- Helpers de Formatação (Item 03: hh:mm:ss) ---
  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
  }

  function formatPct(value) {
    return `${(Number(value) || 0).toFixed(1)}%`;
  }

  // --- Leitura de Configuração do UpChat (SDK / Query / Demo) ---
  function loadExtensionConfig() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1' || params.get('demo') === 'true') {
      state.isDemo = true;
    }
    if (params.get('apiUrl')) state.config.apiUrl = params.get('apiUrl');
    if (params.get('apiKey')) state.config.apiKey = params.get('apiKey');

    // Suporte opcional ao objeto de contexto injetado pelo UpChat em extensões
    if (window.UpChatSDK && typeof window.UpChatSDK.getConfig === 'function') {
      try {
        const cfg = window.UpChatSDK.getConfig() || {};
        if (cfg.apiUrl) state.config.apiUrl = cfg.apiUrl;
        if (cfg.apiKey) state.config.apiKey = cfg.apiKey;
        if (typeof cfg.demo === 'boolean') state.isDemo = cfg.demo;
      } catch (err) {
        console.warn('Falha ao ler UpChatSDK.getConfig:', err);
      }
    }
  }

  // --- Geração de Dados Demo Realistas ---
  function generateDemoChats(days, sector) {
    const chats = [];
    const now = new Date();
    const totalRecords = days * 95;
    let seed = 4219 + days * 17;

    function rand() {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    }

    // Curva realista de horário comercial (pico 09h-18h)
    const hourWeights = [
      1, 1, 1, 1, 1, 2, 4, 9, 18, 26, 28, 25,
      19, 24, 27, 26, 23, 19, 13, 9, 6, 4, 2, 1
    ];
    const weightSum = hourWeights.reduce((a, b) => a + b, 0);

    function pickHour() {
      let target = rand() * weightSum;
      for (let h = 0; h < 24; h++) {
        target -= hourWeights[h];
        if (target <= 0) return h;
      }
      return 10;
    }

    for (let i = 0; i < totalRecords; i++) {
      const dayOffset = Math.floor(rand() * days);
      const dt = new Date(now);
      dt.setDate(now.getDate() - dayOffset);
      dt.setHours(pickHour(), Math.floor(rand() * 60), Math.floor(rand() * 60), 0);

      const user = SUPPORT_USERS[Math.floor(rand() * SUPPORT_USERS.length)];
      const isInitiated = rand() < 0.22;
      const isOpen = dayOffset === 0 && rand() < 0.08;
      const tmprSec = Math.round(35 + rand() * 380); // 35s a ~7min
      const ttmaSec = Math.round(240 + rand() * 1400);
      const tmrTurnSec = Math.round(25 + rand() * 185);

      chats.push({
        id: 10000 + i,
        begintime: dt.toISOString(),
        status: isOpen ? 1 : 0,
        distributionfilter: sector === 'todos' ? (rand() < 0.85 ? 'suporte' : 'noc') : 'suporte',
        close_fk_user: isOpen ? null : user.id,
        initiatedby: isInitiated ? user.id : null,
        assigned_fk_user: user.id,
        first_response_sec: isInitiated ? null : tmprSec,
        duration_sec: ttmaSec,
        avg_turn_sec: tmrTurnSec
      });
    }
    return chats;
  }

  // --- Busca via API/Cubos UpChat (quando hospedado) ---
  async function fetchUpChatChats() {
    if (state.isDemo || !state.config.apiKey) {
      return generateDemoChats(state.periodDays, state.sector);
    }

    const baseUrl = (state.config.apiUrl || window.location.origin).replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/int/getChatsReport`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.config.apiKey}`
      },
      body: JSON.stringify({
        days: state.periodDays,
        distributionfilter: state.sector === 'todos' ? null : state.sector,
        userIds: Array.from(state.selectedUsers)
      })
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ao buscar dados no UpChat`);
    }
    const payload = await res.json();
    return Array.isArray(payload.data) ? payload.data : [];
  }

  // --- Motor de Agregação Client-Side (Itens 01 a 09) ---
  function aggregateData(chats) {
    const selectedSet = state.selectedUsers;
    const filtered = chats.filter((c) => {
      if (state.sector !== 'todos' && c.distributionfilter !== state.sector) return false;
      const ownerId = c.initiatedby || c.close_fk_user || c.assigned_fk_user;
      if (selectedSet.size > 0 && ownerId && !selectedSet.has(ownerId)) return false;
      return true;
    });

    const received = filtered.filter((c) => !c.initiatedby);
    const initiated = filtered.filter((c) => Boolean(c.initiatedby));

    const recClosed = received.filter((c) => c.status === 0).length;
    const recOpen = received.filter((c) => c.status === 1).length;
    const iniClosed = initiated.filter((c) => c.status === 0).length;
    const iniOpen = initiated.filter((c) => c.status === 1).length;

    // Médias de tempo gerais
    const tmprValues = received.map((c) => c.first_response_sec).filter((v) => typeof v === 'number');
    const ttmaValues = filtered.map((c) => c.duration_sec).filter((v) => typeof v === 'number');
    const turnValues = filtered.map((c) => c.avg_turn_sec).filter((v) => typeof v === 'number');

    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

    // Item 04: Volume por Horário (eixo fixo 00h..23h)
    const hourlySum = new Array(24).fill(0);
    const distinctDays = new Set();

    // Item 05: Mapa de Calor 7x24
    const heatmap = Array.from({ length: 7 }, () => new Array(24).fill(0));

    received.forEach((c) => {
      const dt = new Date(c.begintime);
      const h = dt.getHours();
      const d = dt.getDay();
      hourlySum[h] += 1;
      heatmap[d][h] += 1;
      distinctDays.add(dt.toISOString().slice(0, 10));
    });

    const dayCount = Math.max(1, distinctDays.size);
    const hourlyAvg = hourlySum.map((v) => Number((v / dayCount).toFixed(1)));

    // Item 07: Faixas TMPR
    const ranges = [
      { label: 'Até 3 minutos', color: '#10b981', count: 0 },
      { label: 'Acima de 3 e abaixo de 5 minutos', color: '#06b6d4', count: 0 },
      { label: 'De 5 a 10 minutos', color: '#f59e0b', count: 0 },
      { label: 'Acima de 10 minutos', color: '#ef4444', count: 0 }
    ];

    tmprValues.forEach((sec) => {
      if (sec <= 180) ranges[0].count += 1;
      else if (sec < 300) ranges[1].count += 1;
      else if (sec <= 600) ranges[2].count += 1;
      else ranges[3].count += 1;
    });

    const tmprTotal = tmprValues.length || 1;
    const withinMeta = ((ranges[0].count + ranges[1].count) / tmprTotal) * 100;
    const outsideMeta = ((ranges[2].count + ranges[3].count) / tmprTotal) * 100;

    // Item 08: Tabela Consolidada por Atendente
    const byAgent = new Map();
    SUPPORT_USERS.forEach((u) => {
      if (selectedSet.has(u.id)) {
        byAgent.set(u.id, {
          id: u.id,
          name: u.name,
          received: 0,
          initiated: 0,
          ttmaSum: 0,
          ttmaCount: 0,
          tmprSum: 0,
          tmprCount: 0,
          turnSum: 0,
          turnCount: 0
        });
      }
    });

    filtered.forEach((c) => {
      const uid = c.initiatedby || c.close_fk_user || c.assigned_fk_user;
      if (!byAgent.has(uid)) return;
      const row = byAgent.get(uid);
      if (c.initiatedby) row.initiated += 1;
      else row.received += 1;

      if (typeof c.duration_sec === 'number') {
        row.ttmaSum += c.duration_sec;
        row.ttmaCount += 1;
      }
      if (typeof c.first_response_sec === 'number') {
        row.tmprSum += c.first_response_sec;
        row.tmprCount += 1;
      }
      if (typeof c.avg_turn_sec === 'number') {
        row.turnSum += c.avg_turn_sec;
        row.turnCount += 1;
      }
    });

    const agents = Array.from(byAgent.values())
      .map((a) => ({
        ...a,
        total: a.received + a.initiated,
        ttmaAvg: a.ttmaCount ? a.ttmaSum / a.ttmaCount : 0,
        tmprAvg: a.tmprCount ? a.tmprSum / a.tmprCount : 0,
        turnAvg: a.turnCount ? a.turnSum / a.turnCount : 0
      }))
      .sort((a, b) => b.total - a.total);

    const grandTotalAgents = agents.reduce((acc, a) => acc + a.total, 0) || 1;
    agents.forEach((a) => {
      a.sharePct = (a.total / grandTotalAgents) * 100;
    });

    return {
      recTotal: received.length,
      recClosed,
      recOpen,
      iniTotal: initiated.length,
      iniClosed,
      iniOpen,
      tmprAvg: avg(tmprValues),
      ttmaAvg: avg(ttmaValues),
      turnAvg: avg(turnValues),
      hourlySum,
      hourlyAvg,
      heatmap,
      ranges,
      tmprTotal: tmprValues.length,
      withinMeta,
      outsideMeta,
      agents
    };
  }

  // --- Renderização da UI ---
  function renderDashboard(metrics) {
    // KPIs
    document.getElementById('kpiRecTotal').textContent = metrics.recTotal;
    document.getElementById('kpiRecClosed').textContent = metrics.recClosed;
    document.getElementById('kpiRecOpen').textContent = metrics.recOpen;

    document.getElementById('kpiIniTotal').textContent = metrics.iniTotal;
    document.getElementById('kpiIniClosed').textContent = metrics.iniClosed;
    document.getElementById('kpiIniOpen').textContent = metrics.iniOpen;

    document.getElementById('kpiTmprAvg').textContent = formatDuration(metrics.tmprAvg);
    document.getElementById('kpiTtmaAvg').textContent = formatDuration(metrics.ttmaAvg);
    document.getElementById('kpiTmrTurnsAvg').textContent = formatDuration(metrics.turnAvg);

    // Status pill
    const badge = document.getElementById('statusBadge');
    badge.textContent = state.isDemo ? 'Modo Demo (Local)' : 'Conectado UpChat';
    badge.className = `status-pill ${state.isDemo ? 'status-demo' : 'status-live'}`;

    // Gráfico 00h-23h (Item 04)
    const hourlyData = state.hourlyMode === 'sum' ? metrics.hourlySum : metrics.hourlyAvg;
    const maxHour = Math.max(1, ...hourlyData);
    const hourlyEl = document.getElementById('hourlyChartContainer');
    hourlyEl.innerHTML = hourlyData
      .map((val, h) => {
        const pct = Math.round((val / maxHour) * 100);
        const hourLabel = `${String(h).padStart(2, '0')}h`;
        return `
          <div class="vbar-col" title="${hourLabel}: ${val} atendimentos">
            <span class="vbar-val">${val}</span>
            <div class="vbar-fill" style="height: ${Math.max(3, pct)}%"></div>
            <span class="vbar-label">${String(h).padStart(2, '0')}</span>
          </div>
        `;
      })
      .join('');

    // Faixas TMPR (Item 07)
    document.getElementById('slaWithinBadge').textContent = `Dentro da meta (<5m): ${formatPct(metrics.withinMeta)}`;
    document.getElementById('slaOutsideBadge').textContent = `Fora da meta (≥5m): ${formatPct(metrics.outsideMeta)}`;

    const tmprTotal = Math.max(1, metrics.tmprTotal);
    document.getElementById('tmprRangesContainer').innerHTML = metrics.ranges
      .map((r) => {
        const pct = (r.count / tmprTotal) * 100;
        return `
          <div class="range-item">
            <div class="range-item-head">
              <span>${r.label}</span>
              <strong>${r.count} (${formatPct(pct)})</strong>
            </div>
            <div class="range-track">
              <div class="range-fill" style="width: ${pct.toFixed(1)}%; background: ${r.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Mapa de Calor 7x24 (Item 05)
    let maxHeat = 1;
    metrics.heatmap.forEach((row) => row.forEach((v) => { if (v > maxHeat) maxHeat = v; }));

    let hmHtml = '<div class="heatmap-grid"><div></div>';
    for (let h = 0; h < 24; h++) {
      hmHtml += `<div class="hm-head">${String(h).padStart(2, '0')}h</div>`;
    }
    metrics.heatmap.forEach((row, dIdx) => {
      hmHtml += `<div class="hm-day">${DAYS_PT[dIdx]}</div>`;
      row.forEach((val, h) => {
        const ratio = val / maxHeat;
        let bg = 'rgba(124, 58, 237, 0.08)';
        if (ratio > 0.75) bg = 'rgba(236, 72, 153, 0.85)';
        else if (ratio > 0.5) bg = 'rgba(168, 85, 247, 0.68)';
        else if (ratio > 0.25) bg = 'rgba(124, 58, 237, 0.45)';
        else if (val > 0) bg = 'rgba(124, 58, 237, 0.24)';

        hmHtml += `<div class="hm-cell" style="background: ${bg}" title="${DAYS_PT[dIdx]} às ${String(h).padStart(2, '0')}h: ${val}">${val}</div>`;
      });
    });
    hmHtml += '</div>';
    document.getElementById('heatmapContainer').innerHTML = hmHtml;

    // Tabela de Desempenho (Item 08)
    document.getElementById('perfTableBody').innerHTML = metrics.agents
      .map(
        (a) => `
          <tr>
            <td><strong>${a.name}</strong></td>
            <td class="num">${a.received}</td>
            <td class="num">${a.initiated}</td>
            <td class="num"><strong>${a.total}</strong></td>
            <td class="num">${formatPct(a.sharePct)}</td>
            <td class="num">${formatDuration(a.ttmaAvg)}</td>
            <td class="num">${formatDuration(a.tmprAvg)}</td>
            <td class="num">${formatDuration(a.turnAvg)}</td>
          </tr>
        `
      )
      .join('');

    // Barras Horizontais Empilhadas (Item 08)
    const maxAgentTotal = Math.max(1, ...metrics.agents.map((a) => a.total));
    document.getElementById('agentBarsContainer').innerHTML = metrics.agents
      .map((a) => {
        const recW = (a.received / maxAgentTotal) * 100;
        const iniW = (a.initiated / maxAgentTotal) * 100;
        return `
          <div class="agent-bar-row">
            <div class="agent-bar-meta">
              <span><strong>${a.name}</strong></span>
              <span>${a.total} (${formatPct(a.sharePct)})</span>
            </div>
            <div class="agent-bar-track" title="Recebidos: ${a.received} | Iniciados: ${a.initiated}">
              <div class="seg-rec" style="width: ${recW.toFixed(1)}%"></div>
              <div class="seg-ini" style="width: ${iniW.toFixed(1)}%"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderUserCheckboxes() {
    const listEl = document.getElementById('usersCheckboxList');
    listEl.innerHTML = SUPPORT_USERS.map((u) => {
      const checked = state.selectedUsers.has(u.id) ? 'checked' : '';
      return `
        <label class="user-check-item">
          <input type="checkbox" value="${u.id}" ${checked} />
          <span>${u.name} <small style="color:#6b7280">(#${u.id})</small></span>
        </label>
      `;
    }).join('');
    document.getElementById('selectedUsersCount').textContent = state.selectedUsers.size;

    listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.value);
        if (cb.checked) state.selectedUsers.add(id);
        else state.selectedUsers.delete(id);
        document.getElementById('selectedUsersCount').textContent = state.selectedUsers.size;
        refreshViewOnly();
      });
    });
  }

  function refreshViewOnly() {
    const metrics = aggregateData(state.rawChats);
    renderDashboard(metrics);
  }

  async function loadAndRender() {
    try {
      state.rawChats = await fetchUpChatChats();
    } catch (err) {
      console.warn('Fallback para Modo Demo devido a erro na API:', err);
      state.isDemo = true;
      state.rawChats = generateDemoChats(state.periodDays, state.sector);
    }
    refreshViewOnly();
  }

  function bindEvents() {
    document.getElementById('filterPeriod').addEventListener('change', (e) => {
      const val = e.target.value;
      const customWrap = document.getElementById('customDateWrap');
      if (val === 'custom') {
        customWrap.classList.remove('hidden');
      } else {
        customWrap.classList.add('hidden');
        state.periodDays = Number(val);
        loadAndRender();
      }
    });

    document.getElementById('filterSector').addEventListener('change', (e) => {
      state.sector = e.target.value;
      loadAndRender();
    });

    document.getElementById('btnHourlySum').addEventListener('click', () => {
      state.hourlyMode = 'sum';
      document.getElementById('btnHourlySum').classList.add('active');
      document.getElementById('btnHourlyAvg').classList.remove('active');
      refreshViewOnly();
    });

    document.getElementById('btnHourlyAvg').addEventListener('click', () => {
      state.hourlyMode = 'avg';
      document.getElementById('btnHourlyAvg').classList.add('active');
      document.getElementById('btnHourlySum').classList.remove('active');
      refreshViewOnly();
    });

    document.getElementById('btnToggleDemo').addEventListener('click', () => {
      state.isDemo = !state.isDemo;
      loadAndRender();
    });

    document.getElementById('btnRefresh').addEventListener('click', loadAndRender);

    // Dropdown de colaboradores
    const btnUsers = document.getElementById('btnUsersDropdown');
    const menuUsers = document.getElementById('usersDropdownMenu');
    btnUsers.addEventListener('click', (e) => {
      e.stopPropagation();
      menuUsers.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!menuUsers.contains(e.target) && e.target !== btnUsers) {
        menuUsers.classList.add('hidden');
      }
    });

    document.getElementById('btnSelectAllUsers').addEventListener('click', () => {
      state.selectedUsers = new Set(DEFAULT_SELECTED_IDS);
      renderUserCheckboxes();
      refreshViewOnly();
    });

    document.getElementById('btnSelectDefaultUsers').addEventListener('click', () => {
      state.selectedUsers = new Set(DEFAULT_SELECTED_IDS);
      renderUserCheckboxes();
      refreshViewOnly();
    });

    document.getElementById('btnClearUsers').addEventListener('click', () => {
      state.selectedUsers.clear();
      renderUserCheckboxes();
      refreshViewOnly();
    });
  }

  // Inicialização
  loadExtensionConfig();
  renderUserCheckboxes();
  bindEvents();
  loadAndRender();
})();
