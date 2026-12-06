(function () {
  const HOME_PATHS = new Set(['/', '']);
  const SERVICES = [
    {
      title: 'Cloud XScale para reuniones críticas',
      highlight: 'infraestructura robusta',
      price: 'Servidores Cloud desde $7.990/mes',
      body: 'Videoconferencia corporativa apoyada en operación cloud, control por cuenta y servicios listos para ambientes productivos.',
      image: 'url("/static/xscale/hero-cloud.png")'
    },
    {
      title: 'Marketplace de infraestructura',
      highlight: 'automatización y servicios',
      price: 'Storage, respaldo, SaaS y LoadBalancer',
      body: 'Catálogo operativo para comprar, desplegar y administrar servicios XScale con foco en continuidad y trazabilidad.',
      image: 'url("/static/xscale/hero-marketplace.png")'
    },
    {
      title: 'Transformación digital segura',
      highlight: 'ciberseguridad 24/7',
      price: 'Hardening, monitoreo y soporte',
      body: 'Tecnología del futuro con ciberseguridad de clase mundial, respaldos y operación preparada para incidentes.',
      image: 'url("/static/xscale/hero-security.png")'
    }
  ];

  const BOOKING_TOKEN_KEY = 'xscale-booking-token';
  const BOOKING_CONTACT_KEY = 'xscale-booking-contact';

  const dayFormatter = new Intl.DateTimeFormat('es-CL', {
    weekday: 'long',
    day: '2-digit',
    month: 'long'
  });

  function isHome() {
    const path = window.location.pathname.replace(/\/+/g, '/');
    return HOME_PATHS.has(path);
  }

  function isRoom() {
    return !isHome()
      && !window.location.pathname.startsWith('/static/')
      && !window.location.pathname.startsWith('/scheduler-api/');
  }

  function currentRoomName() {
    return safeRoom(decodeURIComponent(window.location.pathname.replace(/^\/+/, '').split('/')[0] || 'default'));
  }

  function safeRoom(value) {
    return value
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80);
  }

  function renderSlide(root, index) {
    const item = SERVICES[index % SERVICES.length];
    root.querySelector('[data-x-title]').innerHTML = `${item.title}<br><strong>${item.highlight}</strong>`;
    root.querySelector('[data-x-card-title]').textContent = item.title;
    root.querySelector('[data-x-price]').textContent = item.price;
    root.querySelector('[data-x-body]').textContent = item.body;
    root.querySelector('[data-x-hero]').style.setProperty('--x-slide-image', item.image);
    root.querySelectorAll('.xscale-dot').forEach((dot, dotIndex) => {
      dot.classList.toggle('active', dotIndex === index);
    });
  }

  function getStoredToken() {
    try {
      return window.sessionStorage.getItem(BOOKING_TOKEN_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function storeToken(token, contact) {
    try {
      if (token) {
        window.sessionStorage.setItem(BOOKING_TOKEN_KEY, token);
      } else {
        window.sessionStorage.removeItem(BOOKING_TOKEN_KEY);
      }
      if (contact) {
        window.sessionStorage.setItem(BOOKING_CONTACT_KEY, JSON.stringify(contact));
      } else {
        window.sessionStorage.removeItem(BOOKING_CONTACT_KEY);
      }
    } catch (_) {}
  }

  function getStoredContact() {
    try {
      const raw = window.sessionStorage.getItem(BOOKING_CONTACT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function buildHome() {
    if (!isHome()) {
      return;
    }

    document.body.classList.add('xscale-home-active');
    let root = document.querySelector('.xscale-home');
    if (!root) {
      root = document.createElement('main');
      root.className = 'xscale-home';
      root.innerHTML = `
      <header class="xscale-topbar">
        <div class="xscale-brand">
          <img src="static/xscale/xscale-mark.svg" alt="XScale">
          <div>
            <div class="xscale-logo-text">XScale Teams</div>
            <div class="xscale-kicker">Infraestructura que crece contigo</div>
          </div>
        </div>
        <div class="xscale-top-actions">
          <button class="xscale-btn secondary" type="button" data-x-open-calendar>Agendar reunión</button>
        </div>
      </header>
      <section class="xscale-hero" data-x-hero>
        <div class="xscale-hero-copy">
          <div class="xscale-eyebrow">UnifixSPA · Tecnología del Futuro</div>
          <h1 data-x-title></h1>
          <p>Impulsamos reuniones, infraestructura y continuidad operacional sobre servicios XScale preparados para empresas exigentes.</p>
          <form class="xscale-join" data-x-form>
            <input data-x-room type="text" autocomplete="off" placeholder="Nombre de la sala" aria-label="Nombre de la sala">
            <button class="xscale-btn" type="submit">Iniciar reunión</button>
          </form>
          <div class="xscale-audio">
            <button type="button" data-x-audio aria-label="Control de audio">♪</button>
            <span data-x-audio-label>Ambiente sonoro corporativo listo</span>
          </div>
        </div>
        <aside class="xscale-service-card">
          <div>
            <div class="xscale-eyebrow">Servicios XScale</div>
            <h2 data-x-card-title></h2>
            <p data-x-body></p>
            <div class="xscale-price" data-x-price></div>
          </div>
          <div class="xscale-slider-controls">
            ${SERVICES.map(() => '<span class="xscale-dot"></span>').join('')}
          </div>
        </aside>
      </section>
      <footer class="xscale-foot">
        <span>Completa tu registro antes de revisar la agenda disponible.</span>
        <button class="xscale-btn secondary" type="button" data-x-open-calendar>Ver agenda protegida</button>
      </footer>
      <section class="xscale-modal-backdrop" data-x-modal aria-hidden="true">
        <div class="xscale-modal" role="dialog" aria-modal="true" aria-label="Agenda XScale">
          <header class="xscale-modal-head">
            <div>
              <div class="xscale-eyebrow">Agenda XScale</div>
              <h2>Registro previo y agenda protegida</h2>
              <p>Primero registramos tus datos. Luego habilitamos el calendario con los bloques disponibles.</p>
            </div>
            <button class="xscale-modal-close" type="button" data-x-close-calendar aria-label="Cerrar">X</button>
          </header>
          <div class="xscale-scheduler-grid">
            <nav class="xscale-days" data-x-days></nav>
            <section class="xscale-day-workspace" data-x-day-workspace></section>
          </div>
        </div>
      </section>
      <audio data-x-player src="static/xscale/black-in-back.mp3" loop preload="auto"></audio>
    `;
      document.body.appendChild(root);
    }

    let active = 0;
    let availability = [];
    let activeDay = null;
    let selected = null;
    let bookingToken = getStoredToken();
    let storedContact = getStoredContact();

    renderSlide(root, active);
    window.setInterval(() => {
      active = (active + 1) % SERVICES.length;
      renderSlide(root, active);
    }, 5000);

    const audio = root.querySelector('[data-x-player]');
    const audioButton = root.querySelector('[data-x-audio]');
    const audioLabel = root.querySelector('[data-x-audio-label]');
    const modal = root.querySelector('[data-x-modal]');
    const daysRoot = root.querySelector('[data-x-days]');
    const workspace = root.querySelector('[data-x-day-workspace]');

    async function playAudio() {
      if (!audio) return false;
      audio.volume = 0.22;
      try {
        await audio.play();
        audioLabel.textContent = 'Música de fondo activa';
        audioButton.textContent = 'Ⅱ';
        return true;
      } catch (_) {
        audioLabel.textContent = 'Presiona para activar el audio';
        audioButton.textContent = '▶';
        return false;
      }
    }

    function formatDay(day) {
      const parsed = new Date(`${day}T12:00:00`);
      return dayFormatter.format(parsed).replace(/^./, item => item.toUpperCase());
    }

    function resetBookingSession() {
      bookingToken = '';
      storedContact = null;
      availability = [];
      activeDay = null;
      selected = null;
      storeToken('', null);
      renderGate();
    }

    function renderDays() {
      if (!bookingToken) {
        daysRoot.innerHTML = '<div class="xscale-day-side-note">El calendario se desbloquea cuando completes el formulario.</div>';
        return;
      }
      daysRoot.innerHTML = availability.map(day => {
        const available = day.slots.filter(slot => slot.available).length;
        return `
          <button class="xscale-day-card ${activeDay?.day === day.day ? 'active' : ''}" type="button" data-x-day="${day.day}">
            <strong>${formatDay(day.day)}</strong>
            <span>${available} bloques disponibles</span>
          </button>
        `;
      }).join('');
    }

    function renderGate(message = '') {
      renderDays();
      workspace.innerHTML = `
        <div class="xscale-intake-shell">
          <div class="xscale-intake-copy">
            <div class="xscale-eyebrow">Paso 1</div>
            <h3>Registra tus datos antes de abrir la agenda</h3>
            <p>Este filtro deja trazabilidad del solicitante y habilita el calendario solo para usuarios registrados.</p>
          </div>
          <form class="xscale-form xscale-intake-form" data-x-intake>
            <div class="xscale-form-grid">
              <input name="first_name" required minlength="2" maxlength="60" placeholder="Nombre">
              <input name="last_name" required minlength="2" maxlength="60" placeholder="Apellido">
              <input name="rut" required placeholder="RUT / Cédula">
              <input name="phone" required placeholder="Teléfono">
              <input name="email" type="email" required placeholder="Correo electrónico">
              <textarea name="reason" required minlength="5" maxlength="1000" placeholder="Motivo de la reunión"></textarea>
            </div>
            <button class="xscale-btn" type="submit">Validar y abrir agenda</button>
            <div class="xscale-status" data-x-status>${message || 'Debes completar este registro antes de revisar horarios.'}</div>
          </form>
        </div>
      `;
    }

    function renderWorkspace(message = '') {
      if (!bookingToken) {
        renderGate(message);
        return;
      }

      if (!activeDay) {
        workspace.innerHTML = `
          <div class="xscale-calendar-shell">
            <div class="xscale-calendar-head">
              <div>
                <div class="xscale-eyebrow">Paso 2</div>
                <h3>Selecciona un día disponible</h3>
                <p>${storedContact ? `Registro activo para ${storedContact.first_name} ${storedContact.last_name}.` : 'Registro activo.'}</p>
              </div>
              <button class="xscale-btn secondary xscale-reset-btn" type="button" data-x-reset-booking>Cambiar datos</button>
            </div>
            <p>Selecciona una fecha desde la columna izquierda para continuar.</p>
          </div>
        `;
        return;
      }

      workspace.innerHTML = `
        <div class="xscale-calendar-shell">
          <div class="xscale-calendar-head">
            <div>
              <div class="xscale-eyebrow">Paso 2</div>
              <h3>${formatDay(activeDay.day)}</h3>
              <p>${storedContact ? `${storedContact.first_name} ${storedContact.last_name}, elige un bloque para confirmar tu reunión.` : 'Elige un bloque para confirmar tu reunión.'}</p>
            </div>
            <button class="xscale-btn secondary xscale-reset-btn" type="button" data-x-reset-booking>Cambiar datos</button>
          </div>
          <div class="xscale-slots">
            ${activeDay.slots.map(slot => `<button class="xscale-slot" type="button" data-x-slot="${slot.time}" ${slot.available ? '' : 'disabled'}>${slot.available ? slot.time : 'Ocupado'}</button>`).join('')}
          </div>
          <form class="xscale-form" data-x-booking>
            <button class="xscale-btn" type="submit">Confirmar agendamiento</button>
            <div class="xscale-status" data-x-status>${message || (selected ? `Horario seleccionado: ${selected.day} a las ${selected.slot}` : 'Selecciona un bloque disponible para confirmar la reserva.')}</div>
          </form>
        </div>
      `;

      if (selected && selected.day === activeDay.day) {
        const selectedButton = workspace.querySelector(`[data-x-slot="${selected.slot}"]`);
        if (selectedButton) {
          selectedButton.classList.add('selected');
        }
      }
    }

    async function verifyStoredToken() {
      if (!bookingToken) {
        return false;
      }
      try {
        const response = await fetch('/scheduler-api/session', {
          credentials: 'same-origin',
          headers: { 'X-Booking-Token': bookingToken }
        });
        if (!response.ok) {
          throw new Error('invalid_session');
        }
        const data = await response.json();
        storedContact = data.booking || storedContact;
        storeToken(bookingToken, storedContact);
        return true;
      } catch (_) {
        resetBookingSession();
        return false;
      }
    }

    async function loadAvailability() {
      if (!bookingToken) {
        renderGate();
        return;
      }

      daysRoot.textContent = 'Cargando agenda...';
      try {
        const response = await fetch(`/scheduler-api/availability?days=21&booking_token=${encodeURIComponent(bookingToken)}`, { credentials: 'same-origin' });
        if (!response.ok) {
          throw new Error('availability_failed');
        }
        const data = await response.json();
        availability = data.days || [];
        if (!activeDay && availability.length) {
          activeDay = availability[0];
        } else if (activeDay) {
          activeDay = availability.find(day => day.day === activeDay.day) || availability[0] || null;
        } else {
          activeDay = availability[0] || null;
        }
        if (selected && (!activeDay || selected.day !== activeDay.day || !activeDay.slots.some(slot => slot.time === selected.slot && slot.available))) {
          selected = null;
        }
        renderDays();
        renderWorkspace();
      } catch (_) {
        daysRoot.textContent = 'No fue posible cargar la agenda.';
        workspace.innerHTML = '<h3>Agenda no disponible</h3><p>Intenta nuevamente en unos minutos.</p>';
      }
    }

    async function openCalendar() {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
      const validToken = await verifyStoredToken();
      if (validToken) {
        await loadAvailability();
      } else {
        renderGate();
      }
    }

    function closeCalendar() {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }

    audioButton.addEventListener('click', async () => {
      if (!audio) return;
      try {
        if (audio.paused) {
          await playAudio();
        } else {
          audio.pause();
          audioButton.textContent = '▶';
          audioLabel.textContent = 'Música en pausa';
        }
      } catch (_) {
        audioButton.textContent = '▶';
        audioLabel.textContent = 'Error al reproducir';
      }
    });

    root.querySelector('[data-x-form]').addEventListener('submit', (event) => {
      event.preventDefault();
      const room = safeRoom(root.querySelector('[data-x-room]').value);
      if (!room) {
        root.querySelector('[data-x-room]').focus();
        return;
      }
      window.location.href = `/${room}`;
    });

    root.querySelectorAll('[data-x-open-calendar]').forEach(button => {
      button.addEventListener('click', openCalendar);
    });
    root.querySelector('[data-x-close-calendar]').addEventListener('click', closeCalendar);
    modal.addEventListener('click', event => {
      if (event.target === modal) {
        closeCalendar();
      }
    });

    daysRoot.addEventListener('click', event => {
      const dayButton = event.target.closest('[data-x-day]');
      if (!dayButton) return;
      activeDay = availability.find(day => day.day === dayButton.dataset.xDay) || null;
      selected = null;
      renderDays();
      renderWorkspace();
    });

    workspace.addEventListener('click', event => {
      const resetButton = event.target.closest('[data-x-reset-booking]');
      if (resetButton) {
        resetBookingSession();
        return;
      }

      const slotButton = event.target.closest('[data-x-slot]');
      if (!slotButton || slotButton.disabled || !activeDay) return;
      selected = { day: activeDay.day, slot: slotButton.dataset.xSlot };
      workspace.querySelectorAll('.xscale-slot').forEach(item => item.classList.remove('selected'));
      slotButton.classList.add('selected');
      const status = workspace.querySelector('[data-x-status]');
      if (status) status.textContent = `Horario seleccionado: ${selected.day} a las ${selected.slot}`;
    });

    workspace.addEventListener('submit', async event => {
      const intakeForm = event.target.closest('[data-x-intake]');
      if (intakeForm) {
        event.preventDefault();
        const status = workspace.querySelector('[data-x-status]');
        const payload = Object.fromEntries(new FormData(intakeForm).entries());
        status.textContent = 'Validando acceso a la agenda...';
        try {
          const response = await fetch('/scheduler-api/intake', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload)
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.booking_token) {
            status.textContent = 'No fue posible validar tus datos. Revisa el formulario.';
            return;
          }
          bookingToken = data.booking_token;
          storedContact = {
            first_name: payload.first_name,
            last_name: payload.last_name,
            email: payload.email
          };
          storeToken(bookingToken, storedContact);
          activeDay = null;
          selected = null;
          await loadAvailability();
        } catch (_) {
          status.textContent = 'No fue posible conectar con el sistema de agenda.';
        }
        return;
      }

      const form = event.target.closest('[data-x-booking]');
      if (!form) return;
      event.preventDefault();
      const status = workspace.querySelector('[data-x-status]');
      if (!selected) {
        status.textContent = 'Selecciona un bloque disponible antes de confirmar.';
        return;
      }
      status.textContent = 'Registrando reunión...';
      try {
        const response = await fetch('/scheduler-api/book', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            day: selected.day,
            slot: selected.slot,
            booking_token: bookingToken
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          status.textContent = data.detail === 'slot_unavailable'
            ? 'Ese horario ya fue tomado. Actualizando agenda.'
            : 'No fue posible agendar con el bloque seleccionado.';
          await loadAvailability();
          return;
        }
        const successMessage = `Reunión confirmada. <a href="${data.meeting_url}" target="_blank" rel="noreferrer">Abrir sala</a>`;
        selected = null;
        activeDay = null;
        availability = [];
        storeToken('', null);
        bookingToken = '';
        storedContact = null;
        renderGate(successMessage);
      } catch (_) {
        status.textContent = 'No fue posible conectar con el sistema de agenda.';
      }
    });

    if (window.location.hash === '#agenda') {
      openCalendar();
    }
  }

  function localParticipantIsModerator() {
    try {
      if (window.APP?.conference?.isLocalParticipantModerator?.()) {
        return true;
      }
      const state = window.APP?.store?.getState?.();
      const local = state?.['features/base/participants']?.local;
      return Boolean(local?.role === 'moderator' || local?.isModerator);
    } catch (_) {
      return false;
    }
  }

  function buildHostPanel() {
    if (!isRoom() || document.querySelector('.xscale-winamp')) {
      return;
    }

    const timer = window.setInterval(() => {
      if (!localParticipantIsModerator()) {
        return;
      }

      window.clearInterval(timer);
      const panel = document.createElement('aside');
      panel.className = 'xscale-winamp minimized';
      panel.innerHTML = `
        <div class="xscale-winamp-title">
          <span>XScale Spotify Bot</span>
          <button type="button" data-host-toggle>ABRIR</button>
        </div>
        <div class="xscale-winamp-body">
          <p>Control del bot musical de Spotify. Busca y reproduce pistas de alta calidad para todos los asistentes.</p>
          
          <div class="xscale-winamp-search-box" style="margin-bottom: 10px;">
            <input type="text" data-host-search placeholder="Buscar pistas en Spotify..." style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #444; background: #222; color: #fff;">
            <div data-host-search-results style="max-height: 150px; overflow-y: auto; background: #111; margin-top: 5px; border-radius: 4px;"></div>
          </div>
          
          <div class="xscale-winamp-display" data-host-display style="background: #000; padding: 10px; border-radius: 4px; border: 1px solid #333; margin-bottom: 10px; display: flex; align-items: center; gap: 10px;">
             <div data-host-artwork style="width: 40px; height: 40px; background: #333; border-radius: 4px;"></div>
             <div style="flex: 1; overflow: hidden;">
                <div data-host-track-name style="font-weight: bold; white-space: nowrap; text-overflow: ellipsis; overflow: hidden;">Sin pista</div>
                <div data-host-artist-name style="font-size: 0.8em; color: #aaa; white-space: nowrap; text-overflow: ellipsis; overflow: hidden;">-</div>
             </div>
          </div>
          
          <label class="xscale-winamp-volume">
            <span>Volumen <strong data-host-volume-label>20%</strong></span>
            <input type="range" data-host-volume min="0" max="100" value="20">
          </label>
          <div class="xscale-winamp-actions" style="margin-top: 10px; display: flex; gap: 5px; justify-content: center;">
            <button type="button" data-host-prev style="flex: 1;">◀◀</button>
            <button type="button" data-host-play style="flex: 1;">▶</button>
            <button type="button" data-host-stop style="flex: 1;">Ⅱ / ■</button>
            <button type="button" data-host-next style="flex: 1;">▶▶</button>
          </div>
          <div data-host-status style="margin-top: 6px; font-size: 0.8em; color: #ff5555; text-align: center; min-height: 1.2em;"></div>
        </div>
      `;
      document.body.appendChild(panel);

      const toggle = panel.querySelector('[data-host-toggle]');
      const searchInput = panel.querySelector('[data-host-search]');
      const searchResults = panel.querySelector('[data-host-search-results]');
      const trackName = panel.querySelector('[data-host-track-name]');
      const artistName = panel.querySelector('[data-host-artist-name]');
      const artwork = panel.querySelector('[data-host-artwork]');
      const volume = panel.querySelector('[data-host-volume]');
      const volumeLabel = panel.querySelector('[data-host-volume-label]');
      const room = currentRoomName();
      
      let searchTimeout = null;
      let eventSource = null;
      let statePollTimer = null;
      let currentState = { status: 'stopped', track_id: null, volume: 20 };

      async function api(path, options) {
        const response = await fetch(path, { credentials: 'same-origin', ...options });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || 'request_failed');
        return data;
      }

      function applyState(state) {
        state = state || {};
        currentState = Object.assign({}, currentState, state || {});
        if (typeof state.volume === 'number') {
          volume.value = state.volume;
          volumeLabel.textContent = `${state.volume}%`;
        }
        
        if (state.track_id) {
          trackName.textContent = state.status === 'playing' ? "Reproduciendo" : "Pausado";
          artistName.textContent = state.track_name || state.track_id;
        } else {
          trackName.textContent = "Sin pista";
          artistName.textContent = "-";
        }

        var playBtn = panel.querySelector('[data-host-play]');
        var stopBtn = panel.querySelector('[data-host-stop]');
        if (playBtn) {
          playBtn.textContent = state.status === 'playing' ? '❚❚' : '▶';
          playBtn.setAttribute('aria-label', state.status === 'playing' ? 'Pausar Spotify' : 'Reproducir Spotify');
        }
        if (stopBtn) {
          stopBtn.textContent = '■';
        }
      }

      async function control(action, extra = {}) {
        const statusEl = panel.querySelector('[data-host-status]');
        const playBtn = panel.querySelector('[data-host-play]');
        try {
          if (statusEl) statusEl.textContent = 'Enviando...';
          if (playBtn) playBtn.disabled = true;
          const data = await api('/scheduler-api/music/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ room, action, ...extra })
          });
          applyState(data.state || {});
          if (statusEl) statusEl.textContent = '';
        } catch (e) {
          const msg = e.message || 'Error al controlar la reproducción';
          if (statusEl) statusEl.textContent = msg;
          console.error('Control error:', msg);
        } finally {
          if (playBtn) playBtn.disabled = false;
        }
      }

      async function performSearch(query) {
        if (!query.trim()) {
          searchResults.innerHTML = '';
          return;
        }
        try {
          const data = await api(`/scheduler-api/music/spotify/search?q=${encodeURIComponent(query)}`);
          if (data.error) {
            const msg = data.error === 'spotify_not_authenticated' ? 'Spotify no autenticado: inicia sesión como host' : 'Error de Spotify: ' + (data.details || data.error);
            searchResults.innerHTML = `<div style="padding: 5px; color: #ff5555;">${msg}</div>`;
            return;
          }
          if (data.tracks && data.tracks.items && data.tracks.items.length > 0) {
            searchResults.innerHTML = data.tracks.items.map(track => {
              const artist = track.artists.map(a => a.name).join(', ');
              const img = track.album.images[2] ? track.album.images[2].url : '';
              return `
                <div class="xscale-search-item" data-uri="${track.uri}" data-name="${track.name.replace(/"/g, '&quot;')}" data-artist="${artist.replace(/"/g, '&quot;')}" data-img="${img}" style="display: flex; align-items: center; gap: 8px; padding: 5px; cursor: pointer; border-bottom: 1px solid #333;">
                  <img src="${img}" style="width: 30px; height: 30px; border-radius: 2px;">
                  <div style="flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;">
                    <div style="font-size: 0.9em; font-weight: bold;">${track.name}</div>
                    <div style="font-size: 0.7em; color: #aaa;">${artist}</div>
                  </div>
                </div>
              `;
            }).join('');
            
            searchResults.querySelectorAll('.xscale-search-item').forEach(item => {
              item.addEventListener('click', () => {
                const uri = item.getAttribute('data-uri');
                const name = item.getAttribute('data-name');
                const art = item.getAttribute('data-artist');
                const img = item.getAttribute('data-img');
                
                trackName.textContent = name;
                artistName.textContent = art;
                artwork.style.backgroundImage = `url(${img})`;
                artwork.style.backgroundSize = 'cover';
                searchResults.innerHTML = '';
                searchInput.value = '';
                
                applyState({ status: 'playing', track_id: uri });
                control('play', { track_id: uri });
              });
            });
          } else {
            searchResults.innerHTML = '<div style="padding: 5px; color: #aaa;">Sin pistas</div>';
          }
        } catch (e) {
          const errorMsg = e.message.includes('spotify') ? 'Error de conexión de Spotify: verifica las credenciales o vuelve a autenticarte' : 'Error al buscar';
          searchResults.innerHTML = `<div style="padding: 5px; color: #ff5555;">${errorMsg}</div>`;
        }
      }

      function refreshState() {
        return api(`/scheduler-api/music/state?room=${encodeURIComponent(room)}`)
          .then(applyState)
          .catch(() => {});
      }

      function connectEvents() {
        if (eventSource) {
          try { eventSource.close(); } catch (_) {}
          eventSource = null;
        }
        if (statePollTimer) return;
        refreshState();
        statePollTimer = window.setInterval(refreshState, 3000);
      }

      toggle.addEventListener('click', () => {
        panel.classList.toggle('minimized');
        toggle.textContent = panel.classList.contains('minimized') ? 'ABRIR' : 'MIN';
      });

      searchInput.addEventListener('input', (e) => {
        if (searchTimeout) clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => performSearch(e.target.value), 300);
      });

      panel.querySelector('[data-host-play]').addEventListener('click', () => {
        control(currentState.status === 'playing' ? 'pause' : 'play');
      });
      panel.querySelector('[data-host-stop]').addEventListener('click', () => control('pause'));
      volume.addEventListener('input', () => {
        volumeLabel.textContent = `${volume.value}%`;
        control('volume', { volume: Number(volume.value) });
      });
      panel.querySelector('[data-host-prev]').addEventListener('click', () => control('prev'));
      panel.querySelector('[data-host-next]').addEventListener('click', () => control('next'));

      connectEvents();
      // Ensure the room exists in music_state without blocking the event stream.
      control('volume', { volume: 20 });
    }, 1500);
  }

  function boot() {
    buildHome();
    buildHostPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
