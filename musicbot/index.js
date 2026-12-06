const http = require('http');
const puppeteer = require('puppeteer-core');

const BASE_URL = (process.env.BASE_URL || 'https://teams.solucionesunifix.cl').replace(/\/+$/, '');
const SCHEDULER_BASE_URL = (process.env.SCHEDULER_BASE_URL || 'http://scheduler:8010').replace(/\/+$/, '');
const PUBLIC_SCHEDULER_URL = (process.env.PUBLIC_SCHEDULER_URL || 'https://teams.solucionesunifix.cl/scheduler-api').replace(/\/+$/, '');
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || '/usr/bin/google-chrome';
const BOT_DISPLAY_NAME = process.env.BOT_DISPLAY_NAME || 'XScale Music Bot';
const BOT_POLL_MS = Number(process.env.BOT_POLL_MS || 2000);
const BOT_IDLE_MS = Number(process.env.BOT_IDLE_MS || 90000);
const BOT_HEADLESS = (process.env.BOT_HEADLESS || 'true') !== 'false';
const BOT_AUTH_USER = process.env.BOT_AUTH_USER || '';
const BOT_AUTH_PASSWORD = process.env.BOT_AUTH_PASSWORD || '';

const rooms = new Map();
let browserPromise;
let lastPollStatus = { ok: false, checkedAt: null, error: 'starting' };

function log(message, extra = {}) {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    msg: message,
    ...extra
  }));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function clickJoinButton(page) {
  return page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"]'));
    const trigger = candidates.find(element => {
      const text = (element.innerText || element.textContent || '').trim().toLowerCase();
      return text.includes('join') || text.includes('unirse') || text.includes('entrar') || text.includes('continuar');
    });
    if (!trigger) return false;
    trigger.click();
    return true;
  });
}

async function clickLoginTrigger(page) {
  return page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"]'));
    const trigger = candidates.find(element => {
      const text = (element.innerText || element.textContent || '').trim().toLowerCase();
      return text.includes('iniciar sesi') || text.includes('login') || text.includes('host');
    });
    if (!trigger) return false;
    trigger.click();
    return true;
  });
}

async function submitCredentials(page) {
  return page.evaluate(({ user, password }) => {
    const passwordInput = document.querySelector('input[type="password"]');
    if (!passwordInput) return { submitted: false, reason: 'missing_password_input' };

    const textInput = Array.from(document.querySelectorAll('input')).find(input => {
      const type = (input.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'email';
    });

    const setValue = (input, value) => {
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      descriptor.set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    if (textInput) setValue(textInput, user);
    setValue(passwordInput, password);

    const submitButton = Array.from(document.querySelectorAll('button, [role="button"]')).find(element => {
      const text = (element.innerText || element.textContent || '').trim().toLowerCase();
      return text.includes('iniciar sesi') || text.includes('login') || text.includes('submit') || text.includes('continuar');
    });

    if (submitButton) {
      submitButton.click();
      return { submitted: true, via: 'button' };
    }

    const form = passwordInput.closest('form');
    if (form) {
      form.requestSubmit();
      return { submitted: true, via: 'form' };
    }

    passwordInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    passwordInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    return { submitted: true, via: 'enter' };
  }, { user: BOT_AUTH_USER, password: BOT_AUTH_PASSWORD });
}

async function ensureAuthenticated(page, room) {
  if (!BOT_AUTH_USER || !BOT_AUTH_PASSWORD) {
    return false;
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const authState = await page.evaluate(() => {
      const text = document.body ? (document.body.innerText || '').toLowerCase() : '';
      return {
        hasPasswordInput: Boolean(document.querySelector('input[type="password"]')),
        hasAuthPrompt: text.includes('waiting for the host')
          || text.includes('esperando al anfitri')
          || text.includes('conference.authenticationrequired')
          || text.includes('iniciar sesi')
          || text.includes('login')
          || text.includes('host')
      };
    }).catch(() => ({ hasPasswordInput: false, hasAuthPrompt: false }));

    if (!authState.hasPasswordInput && authState.hasAuthPrompt) {
      const clicked = await clickLoginTrigger(page).catch(() => false);
      if (clicked) {
        log('bot_auth_trigger_clicked', { room, attempt });
        await sleep(1500);
      }
    }

    const submitted = await submitCredentials(page).catch(error => ({
      submitted: false,
      reason: error ? error.message || error.toString() : 'unknown'
    }));

    if (submitted.submitted) {
      log('bot_auth_submitted', { room, attempt, via: submitted.via || null });
      await Promise.race([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => null),
        sleep(3000)
      ]);
      await sleep(1500);
      return true;
    }

    if (!authState.hasAuthPrompt) {
      return false;
    }

    log('bot_auth_waiting_for_form', { room, attempt, reason: submitted.reason || null });
    await sleep(1500);
  }

  return false;
}

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({
      executablePath: CHROMIUM_PATH,
      headless: BOT_HEADLESS ? 'new' : false,
      args: [
        '--allow-running-insecure-content',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-networking',
        '--disable-dev-shm-usage',
        '--disable-features=Translate,BackForwardCache,MediaRouter',
        '--disable-gpu',
        '--disable-renderer-backgrounding',
        '--disable-setuid-sandbox',
        '--disable-sync',
        '--no-first-run',
        '--no-sandbox',
        '--use-fake-ui-for-media-stream',
        '--ignore-certificate-errors',
        '--unsafely-treat-insecure-origin-as-secure=https://teams.solucionesunifix.cl'
      ]
    });
  }
  return browserPromise;
}

class RoomBot {
  constructor(room) {
    this.room = room;
    this.page = null;
    this.ready = false;
    this.lastSeenAt = Date.now();
  }

  async init() {
    const browser = await getBrowser();
    this.page = await browser.newPage();

    this.page.on('console', message => {
      const text = message.text();
      log('bot_console', { room: this.room, text });
    });

    const joinUrl = `${BASE_URL}/${encodeURIComponent(this.room)}#config.startWithAudioMuted=false&config.startWithVideoMuted=true&config.disableSelfView=true&config.startSilent=false&config.requireDisplayName=false&userInfo.displayName=%22${encodeURIComponent(BOT_DISPLAY_NAME)}%22`;

    await this.page.evaluateOnNewDocument(() => {
      console.log('AUDIO_PATCH: evaluateOnNewDocument running');
      const origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = function(c) {
        if (c && c.audio && typeof c.audio === 'object') {
          console.log('AUDIO_PATCH: intercepting GUM constraints:', JSON.stringify(c.audio));
          c.audio.echoCancellation = false;
          c.audio.noiseSuppression = false;
          c.audio.autoGainControl = false;
        }
        return origGUM(c);
      };
      const origAC = MediaStreamTrack.prototype.applyConstraints;
      MediaStreamTrack.prototype.applyConstraints = function(constraints) {
        if (constraints) {
          console.log('AUDIO_PATCH: intercepting applyConstraints:', JSON.stringify(constraints));
          constraints.echoCancellation = false;
          constraints.noiseSuppression = false;
          constraints.autoGainControl = false;
        }
        return origAC.call(this, constraints);
      };
    });

    await this.page.goto(joinUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await sleep(4000);
    await ensureAuthenticated(this.page, this.room);
    await clickJoinButton(this.page).catch(() => false);
    await sleep(2000);
    await ensureAuthenticated(this.page, this.room);
    await clickJoinButton(this.page).catch(() => false);
    await this.page.waitForFunction(() => Boolean(window.APP?.conference), { timeout: 120000 });

    await this.page.evaluate(async (internalUrl, publicUrl, roomName) => {
      window.onSpotifyWebPlaybackSDKReady = () => {
        const player = new window.Spotify.Player({
          name: 'XScale Music Bot',
          getOAuthToken: async cb => {
            try {
              const res = await fetch(`${publicUrl}/music/spotify/token`);
              const data = await res.json();
              cb(data.access_token);
            } catch (e) {
              console.error('Failed to get Spotify token', e);
            }
          },
          volume: 1.0
        });

        player.addListener('ready', async ({ device_id }) => {
          console.log('Ready with Device ID', device_id);
          try {
            if (typeof player.activateElement === 'function') {
              await player.activateElement();
              console.log('Spotify player activated');
            }
            await fetch(`${publicUrl}/music/spotify/device`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ room: roomName, device_id })
            });
          } catch (e) {
            console.error('Failed to register device', e);
          }
        });

        player.addListener('not_ready', ({ device_id }) => {
          console.log('Device ID has gone offline', device_id);
        });

        player.addListener('player_state_changed', state => {
          if (!state) {
            console.log('Player state changed null');
            return;
          }
          console.log('Player state changed', JSON.stringify({
            paused: state.paused,
            position: state.position,
            duration: state.duration,
            track: state.track_window?.current_track?.uri || null,
            name: state.track_window?.current_track?.name || null
          }));
        });

        if (typeof player.activateElement === 'function') {
          player.activateElement().catch(e => console.error('Spotify activate failed', e));
        }
        player.connect();
        window.__xscaleSpotifyPlayer = player;
      };

      const script = document.createElement('script');
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      document.body.appendChild(script);

    }, SCHEDULER_BASE_URL, PUBLIC_SCHEDULER_URL, this.room);

    this.ready = true;
    log('bot_room_joined', { room: this.room });
  }

  async keepAlive() {
    this.lastSeenAt = Date.now();
    if (!this.ready) {
      await this.init();
    }
  }

  shouldExpire() {
    return Date.now() - this.lastSeenAt > BOT_IDLE_MS;
  }

  async close() {
    try {
      if (this.page) {
        if (this.ready) {
          await this.page.evaluate(() => {
            if (window.__xscaleSpotifyPlayer) {
              window.__xscaleSpotifyPlayer.disconnect();
            }
          }).catch(() => {});
        }
        await this.page.close();
      }
    } catch (error) {
      log('bot_room_close_error', { room: this.room, error: error ? error.message || error.toString() : 'unknown' });
    } finally {
      this.page = null;
      this.ready = false;
    }
  }
}

async function readActiveRooms() {
  const response = await fetch(`${SCHEDULER_BASE_URL}/music/active`);
  if (!response.ok) throw new Error(`scheduler_music_active_failed:${response.status}`);
  const payload = await response.json().catch(() => ({}));
  return payload.states || [];
}

async function syncBots() {
  const states = await readActiveRooms();
  const activeRooms = new Set();

  for (const state of states) {
    if (!state.room || state.status === 'stopped') continue;

    let bot = rooms.get(state.room);
    if (!bot) {
      bot = new RoomBot(state.room);
      rooms.set(state.room, bot);
    }
    try {
      await bot.keepAlive();
      activeRooms.add(state.room);
    } catch (error) {
      log('bot_room_sync_failed', {
        room: state.room,
        error: error ? error.message || error.toString() : 'unknown'
      });
      await bot.close();
      rooms.delete(state.room);
    }
  }

  for (const [room, bot] of rooms.entries()) {
    if (activeRooms.has(room)) continue;
    if (bot.shouldExpire()) {
      await bot.close();
      rooms.delete(room);
      log('bot_room_expired', { room });
    }
  }
}

async function pollForever() {
  while (true) {
    try {
      await syncBots();
      lastPollStatus = { ok: true, checkedAt: new Date().toISOString(), error: null };
    } catch (error) {
      lastPollStatus = { ok: false, checkedAt: new Date().toISOString(), error: error ? error.message || error.toString() : 'unknown' };
      log('bot_poll_failed', { error: error ? error.message || error.toString() : 'unknown' });
    }
    await sleep(BOT_POLL_MS);
  }
}

http.createServer((req, res) => {
  if (req.url !== '/health') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false }));
    return;
  }
  res.writeHead(lastPollStatus.ok ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: lastPollStatus.ok, sessions: Array.from(rooms.keys()), ...lastPollStatus }));
}).listen(8011, () => log('bot_health_server_ready', { port: 8011 }));

pollForever().catch(error => {
  log('bot_fatal', { error: error ? error.message || error.toString() : 'unknown' });
  process.exit(1);
});
