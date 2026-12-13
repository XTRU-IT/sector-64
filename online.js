const byId = id => document.getElementById(id);
const invitePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const labels = {
  origin: 'Обновите страницу и попробуйте ещё раз.',
  invalid_nick: 'Введите от 3 до 24 символов. Подойдут буквы, цифры, пробел, дефис и подчёркивание.',
  nick_taken: 'Этот ник уже занят.',
  login_required: 'Войдите через Яндекс, чтобы продолжить.',
  nick_required: 'Сначала выберите игровой ник.',
  login_unavailable: 'Вход через Яндекс пока недоступен.',
  invite_unavailable: 'Это приглашение уже использовано или истекло.',
  position_changed: 'Позиция уже изменилась.',
  not_your_turn: 'Сейчас ход соперника.',
  illegal_move: 'Этот ход недоступен.',
};
export const messageFor = error => labels[error?.message] ?? 'Не удалось связаться с сервером. Попробуйте ещё раз.';
const percent = value => value === null ? '—' : new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(value) + ' %';

export async function api(path, body) {
  const res = await fetch('/api/' + path, {
    cache: 'no-store', signal: AbortSignal.timeout(10_000),
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { data });
  return data;
}

function setMessage(id, text) {
  const item = byId(id);
  item.textContent = text;
  item.hidden = !text;
}

function statsCard(title, stats) {
  const card = document.createElement('section');
  card.className = 'profile-card';
  const header = document.createElement('div');
  header.className = 'profile-card-heading';
  const heading = document.createElement('h4');
  heading.textContent = title;
  const rate = document.createElement('span');
  rate.className = 'profile-rate';
  rate.textContent = stats.percent === null ? '— %' : percent(stats.percent);
  rate.title = 'Процент побед';
  header.append(heading, rate);

  const values = document.createElement('dl');
  values.className = 'profile-counts';
  for (const [label, key] of [['Игры', 'games'], ['Победы', 'wins'], ['Поражения', 'losses'], ['Ничьи', 'draws']]) {
    const item = document.createElement('div');
    const name = document.createElement('dt');
    name.textContent = label;
    const value = document.createElement('dd');
    value.textContent = stats[key];
    item.append(name, value);
    values.append(item);
  }
  card.append(header, values);
  return card;
}

export function createPortal({ startMatch, currentMatch, submitMove, returnToGameMenu }) {
  const account = byId('account-dialog');
  const lobby = byId('online-dialog');
  const leaders = byId('leaders-dialog');
  const login = byId('yandex-login');
  const nickForm = byId('nick-form');
  const filters = byId('leader-filters');
  const url = new URL(location.href);
  let invite = url.searchParams.get('invite');
  if (!invitePattern.test(invite ?? '')) invite = null;
  let me;
  let enabled = false;
  let waiting;
  let queue = false;
  let lobbyBusy = false;
  let lobbyTimer;
  let lobbyRevision = 0;
  let offset = 0;
  let leadersRequest = 0;
  let openOnlineAfterNick = false;

  function displayAccount(error = '') {
    byId('account-login').hidden = !enabled || Boolean(me);
    login.href = '/api/auth/start' + (invite ? '?invite=' + invite : '');
    nickForm.hidden = !me || Boolean(me.nick);
    byId('account-footer').hidden = !me;
    setMessage('account-message', error || (!enabled && !me ? labels.login_unavailable : ''));
    const stats = byId('account-stats');
    stats.hidden = !me?.nick;
    if (!me?.nick) return;
    byId('account-name').textContent = me.nick;
    byId('account-modes').replaceChildren(statsCard('С ботом', me.stats.bot), statsCard('С игроками', me.stats.pvp));
  }

  async function refresh() {
    const info = await api('me');
    me = info.player;
    enabled = info.login;
    for (const id of ['open-account', 'open-leaders', 'new-online', 'new-account', 'new-leaders']) byId(id).hidden = false;
  }

  function show(dialog) {
    byId('new-dialog').close();
    if (!dialog.open) dialog.showModal();
  }

  async function openAccount(error = '') {
    displayAccount(error);
    show(account);
    try {
      await refresh();
      displayAccount(error);
    } catch (failure) {
      setMessage('account-message', messageFor(failure));
    }
  }

  function finishLobby(match) {
    clearTimeout(lobbyTimer);
    lobbyRevision++;
    waiting = null;
    queue = false;
    invite = null;
    startMatch(match);
    lobby.close();
  }

  function displayLobby(message = '') {
    const live = currentMatch()?.mode === 'pvp' && currentMatch().status === 'active';
    byId('online-options').hidden = Boolean(waiting || queue || live);
    byId('invite-link-box').hidden = !waiting;
    if (waiting) byId('invite-link').value = location.origin + '/?invite=' + waiting.id;
    byId('cancel-wait').hidden = !waiting && !queue;
    byId('surrender').hidden = !live;
    byId('online-footer').hidden = !waiting && !queue && !live;
    const notice = byId('online-message');
    notice.toggleAttribute('data-waiting', Boolean(waiting || queue));
    notice.toggleAttribute('data-searching', queue && !message);
    setMessage('online-message', message || (waiting ? 'Ждём друга.' :
      queue ? 'Ищем достойного соперника' : live ? 'Соперник · ' + currentMatch().opponent : ''));
  }

  function pollLobby() {
    clearTimeout(lobbyTimer);
    if (!lobby.open || (!waiting && !queue)) return;
    lobbyTimer = setTimeout(async () => {
      if (lobbyBusy) return pollLobby();
      const pendingInvite = waiting?.id;
      const request = lobbyRevision;
      try {
        const { match, searching } = pendingInvite ? await api('matches/' + pendingInvite) : await api('queue');
        if (!lobby.open || request !== lobbyRevision) return;
        if (match?.status === 'active') return finishLobby(match);
        if (match?.status === 'cancelled') {
          waiting = null;
          displayLobby('Приглашение истекло.');
        } else if (queue && !searching) {
          queue = false;
          displayLobby('Поиск завершён. Можно начать новый.');
        }
      } catch (error) {
        if (!lobby.open || request !== lobbyRevision) return;
        if (queue) {
          queue = false;
          displayLobby(messageFor(error));
          return lobbyAction(async () => {
            const { match } = await api('queue/cancel', {});
            if (match?.status === 'active' && lobby.open) finishLobby(match);
          });
        }
        displayLobby(messageFor(error));
      }
      pollLobby();
    }, waiting ? 850 : 1500);
  }

  async function lobbyAction(work) {
    if (lobbyBusy) return;
    lobbyRevision++;
    lobbyBusy = true;
    const buttons = ['invite-friend', 'search-rival', 'cancel-wait'].map(byId);
    buttons.forEach(button => { button.disabled = true; });
    try {
      await work();
    } catch (error) {
      if (error.data?.match?.status === 'active') finishLobby(error.data.match);
      else if (lobby.open) displayLobby(messageFor(error));
    } finally {
      lobbyBusy = false;
      buttons.forEach(button => { button.disabled = false; });
      pollLobby();
    }
  }

  function openLobby() {
    if (!me?.nick) {
      openOnlineAfterNick = true;
      return openAccount(enabled ? (me ? labels.nick_required : labels.login_required) : labels.login_unavailable);
    }
    openOnlineAfterNick = false;
    displayLobby();
    show(lobby);
    if (currentMatch()?.mode === 'pvp' && currentMatch().status === 'active') return;
    if (invite) {
      return lobbyAction(async () => {
        const { match } = await api('join', { id: invite });
        if (match.status === 'waiting') {
          waiting = match;
          displayLobby();
        } else if (match.status === 'active' || match.status === 'finished') {
          finishLobby(match);
        } else {
          displayLobby(labels.invite_unavailable);
        }
      });
    }
    return lobbyAction(async () => {
      const { match } = await api('duel');
      if (match?.status === 'active' && lobby.open) finishLobby(match);
    });
  }

  async function loadLeaders() {
    const serial = ++leadersRequest;
    const query = new URLSearchParams(new FormData(filters));
    query.set('offset', offset);
    const table = byId('leader-table');
    const results = byId('leader-results');
    const pages = byId('leader-pages');
    results.hidden = true;
    pages.hidden = true;
    setMessage('leaders-message', 'Загрузка…');
    try {
      const { total, rows } = await api('leaders?' + query);
      if (serial !== leadersRequest) return;
      setMessage('leaders-message', rows.length ? '' : query.get('sort') === 'percent'
        ? 'Пока нет игроков с 10 завершёнными партиями и процентом побед.' : 'Пока нет завершённых партий.');
      table.tBodies[0].replaceChildren(...rows.map((entry, index) => {
        const row = document.createElement('tr');
        for (const value of [offset + index + 1, entry.nick, entry.games, percent(entry.percent)]) {
          row.insertCell().textContent = value;
        }
        return row;
      }));
      results.hidden = !rows.length;
      results.scrollTop = 0;
      pages.hidden = total <= 50;
      byId('leader-range').textContent = `${offset + 1}–${offset + rows.length} / ${total}`;
      byId('leaders-prev').disabled = offset === 0;
      byId('leaders-next').disabled = offset + rows.length >= total;
    } catch (error) {
      if (serial === leadersRequest) setMessage('leaders-message', messageFor(error));
    }
  }

  byId('open-account').onclick = () => openAccount();
  byId('new-account').onclick = () => openAccount();
  byId('new-online').onclick = openLobby;
  const openLeaders = () => {
    show(leaders);
    offset = 0;
    loadLeaders();
  };
  byId('open-leaders').onclick = openLeaders;
  byId('new-leaders').onclick = openLeaders;
  filters.onchange = () => { offset = 0; loadLeaders(); };
  byId('leaders-prev').onclick = () => { offset -= 50; loadLeaders(); };
  byId('leaders-next').onclick = () => { offset += 50; loadLeaders(); };

  nickForm.onsubmit = async event => {
    event.preventDefault();
    const button = nickForm.querySelector('button');
    button.disabled = true;
    try {
      const data = await api('nick', { nick: nickForm.elements.nick.value });
      me = data.player;
      displayAccount();
      if (invite || openOnlineAfterNick) {
        account.close();
        openLobby();
      }
    } catch (error) {
      setMessage('account-message', messageFor(error));
    } finally {
      button.disabled = false;
    }
  };
  byId('account-logout').onclick = async () => {
    try {
      await api('logout', {});
      me = null;
      displayAccount();
      if (currentMatch()) returnToGameMenu(true);
    } catch (error) {
      setMessage('account-message', messageFor(error));
    }
  };
  byId('invite-friend').onclick = () => lobbyAction(async () => {
    const { match } = await api('invite', {});
    if (match.status === 'active') return finishLobby(match);
    if (!lobby.open) return;
    waiting = match;
    displayLobby();
  });
  byId('search-rival').onclick = () => lobbyAction(async () => {
    queue = true;
    displayLobby();
    let match;
    try {
      ({ match } = await api('queue', {}));
    } catch (error) {
      queue = false;
      throw error;
    }
    if (!lobby.open) {
      if (!match) await api('queue/cancel', {});
      return;
    }
    if (match) return finishLobby(match);
    displayLobby();
  });
  byId('cancel-wait').onclick = () => lobbyAction(async () => {
    if (waiting) await api('matches/' + waiting.id, { kind: 'cancel', version: waiting.version });
    if (queue) {
      const { match } = await api('queue/cancel', {});
      if (match) return finishLobby(match);
    }
    waiting = null;
    queue = false;
    invite = null;
    displayLobby();
  });
  byId('copy-invite').onclick = async () => {
    const link = byId('invite-link');
    try {
      await navigator.clipboard.writeText(link.value);
      displayLobby('Ссылка скопирована. Ждём друга.');
    } catch {
      link.select();
      displayLobby('Выделенную ссылку можно скопировать вручную.');
    }
  };
  byId('surrender').onclick = () => {
    if (confirm('Сдаться? Сопернику засчитается победа.')) {
      lobby.close();
      submitMove({ kind: 'surrender' });
    }
  };
  lobby.addEventListener('close', () => {
    clearTimeout(lobbyTimer);
    lobbyRevision++;
    if (queue) {
      queue = false;
      api('queue/cancel', {}).catch(() => {});
    }
  });
  for (const dialog of [account, lobby, leaders]) {
    dialog.addEventListener('close', () => returnToGameMenu());
  }

  return {
    async init() {
      try {
        await refresh();
      } catch {
        return; // Static copy of the game.
      }
      const savedMatch = url.searchParams.get('match');
      if (url.searchParams.get('login') === 'failed') return openAccount('Вход через Яндекс не завершился. Попробуйте ещё раз.');
      if (me && !me.nick) return openAccount();
      if (invite) return openLobby();
      if (me?.nick && invitePattern.test(savedMatch ?? '')) {
        try {
          const { match } = await api('matches/' + savedMatch);
          if (match.status === 'active' || match.status === 'finished') startMatch(match);
        } catch { /* The saved URL is no longer available. */ }
      }
    },
    get onlineBot() { return Boolean(me?.nick); },
    openLobby,
  };
}
