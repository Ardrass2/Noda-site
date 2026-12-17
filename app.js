'use strict';
const $ = id => document.getElementById(id);
const dialog = $('dialog');
let settings = {mode:'local'};
let nickname = 'Гость ' + (1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 9000);
let session, testPeer, installPrompt, toastTimer;
try {
  nickname = localStorage.getItem('noda-name')?.trim().slice(0,32) || nickname;
  localStorage.setItem('noda-name', nickname);
} catch { /* Storage is optional, including on file: URLs. */ }
$('nickname').textContent = nickname;

function svg(name) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(icon.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  icon.append(use);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}
function show(view, heading) {
  $('heading').textContent = heading;
  $('error').hidden = true;
  $('content').replaceChildren($(view+'View').content.cloneNode(true));
  dialog.dataset.view = view;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function error(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
  if (message) $('error').scrollIntoView({block:'nearest'});
}
function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 3300);
}
function dismiss() {
  testPeer?.close();
  testPeer = null;
  if (dialog.dataset.view === 'connect' && !session?.opened) dispose();
  dialog.close();
  $('content').replaceChildren();
}
$('close').onclick = dismiss;
dialog.oncancel = e => { e.preventDefault(); dismiss(); };
$('profile').onclick = () => {
  show('profile', 'Имя в чате');
  $('name').value = nickname;
  $('name').select();
  $('profileForm').onsubmit = e => {
    e.preventDefault();
    const name = $('name').value.trim();
    if (!name) return error('Введите имя.');
    nickname = name;
    $('nickname').textContent = nickname;
    try { localStorage.setItem('noda-name', nickname); } catch { toast('Имя сохранено до обновления страницы.'); }
    dismiss();
  };
};
$('help').onclick = () => {
  show('help', 'Как подключиться');
  $('install').hidden = !installPrompt;
  $('install').onclick = async () => {
    $('install').hidden = true;
    await installPrompt.prompt();
    installPrompt = null;
  };
};
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  if ($('install')) $('install').hidden = false;
});

const modes = {
  internet: ['Интернет · STUN', 'Браузер ищет прямой путь через роутеры. STUN от Cloudflare и Google видит ваш IP, но не получает сообщения.'],
  local: ['Без серверов', 'Без STUN и TURN. Для одной сети или устройств с прямым доступом. Если вы в разных сетях за роутерами, выберите «Интернет · STUN».'],
  turn: ['С TURN', 'Если прямой путь недоступен, TURN передаст зашифрованные данные. Укажите реквизиты вашего провайдера. В обычном режиме также используется STUN от Cloudflare и Google.']
};
function readSettings() {
  const mode = $('mode').value;
  if (mode !== 'turn') return {mode};
  return {mode, urls:$('urls').value, username:$('username').value, credential:$('credential').value, only:$('only').checked};
}
function openSettings() {
  show('settings', 'Настройки сети');
  $('mode').value = settings.mode;
  for (const id of ['urls','username','credential']) $(id).value = settings[id] || '';
  $('only').checked = !!settings.only;
  function refresh() {
    testPeer?.close();
    testPeer = null;
    $('test').disabled = false;
    $('testResult').hidden = true;
    error('');
    const mode = $('mode').value;
    $('turnFields').hidden = mode !== 'turn';
    $('modeInfo').textContent = modes[mode][1];
  }
  $('settingsForm').oninput = refresh;
  $('urls').onpaste = e => {
    const text = e.clipboardData?.getData('text')?.trim();
    if (!text || !['[','{'].includes(text[0])) return;
    e.preventDefault();
    refresh();
    try {
      const imported = NodaRTC.parseTurn(text);
      for (const id of ['urls','username','credential']) $(id).value = imported[id];
      $('testResult').textContent = 'Загружена первая запись TURN. Проверьте адреса перед подключением.';
      $('testResult').hidden = false;
    } catch (e) { error(e.message); }
  };
  refresh();
  $('settingsForm').onsubmit = e => {
    e.preventDefault();
    try {
      const options = readSettings();
      NodaRTC.configuration(options);
      settings = options;
      $('modeLabel').textContent = modes[options.mode][0];
      dismiss();
    } catch (e) { error(e.message); }
  };
  $('test').onclick = async () => {
    const options = readSettings();
    const result = $('testResult');
    let pc;
    try {
      error('');
      pc = testPeer = NodaRTC.peer(options);
      pc.createDataChannel('probe');
      $('test').disabled = true;
      result.hidden = false;
      result.textContent = 'Проверяем доступные маршруты…';
      const {types, note} = await NodaRTC.describe(pc, options);
      if (testPeer !== pc) return;
      result.textContent = note || (types.has('relay') ? 'TURN выдал адрес ретранслятора.' :
        types.has('srflx') ? 'Получен внешний адрес через STUN.' : 'Есть локальный адрес WebRTC.');
      result.scrollIntoView({block:'nearest'});
    } catch (e) {
      if (!pc || testPeer === pc) { result.hidden = true; error(e.message); }
    } finally {
      pc?.close();
      if (pc && testPeer === pc) { testPeer = null; $('test').disabled = false; }
    }
  };
}
$('network').onclick = $('settings').onclick = openSettings;

function dispose() {
  const old = session;
  session = null;
  if (!old) return;
  clearTimeout(old.timeout);
  clearTimeout(old.typing);
  old.files?.close();
  old.channel?.close();
  old.pc.close();
  old.urls.forEach(url => URL.revokeObjectURL(url));
}
function fail(s, message) {
  if (session !== s) return;
  dispose();
  $('heading').textContent = 'Нет соединения';
  for (const id of ['busy','incoming','outgoing','pending']) $(id).hidden = true;
  $('retry').hidden = false;
  error(message);
}
function waitForConnection(s) {
  $('busy').hidden = false;
  $('waiting').textContent = 'Устанавливаем защищённое соединение…';
  $('outgoing').hidden = $('incoming').hidden = true;
  s.timeout = setTimeout(() => fail(s, 'Время ожидания истекло. Проверьте сеть и создайте новое приглашение. Для закрытых сетей попробуйте TURN.'), 40000);
}
function prepare(host, invite) {
  const pc = NodaRTC.peer(settings);
  const s = session = {
    pc, host, id:invite?.sid || NodaRTC.id(), urls:[], pending:new Map(), assets:new Map(),
    peerName:'Собеседник', route:'WebRTC', code:'', lastTyping:0
  };
  pc.onconnectionstatechange = () => {
    if (session !== s || s.closed) return;
    if (['failed','closed'].includes(pc.connectionState)) disconnected(s);
    else if (s.opened) {
      setState(s, pc.connectionState === 'disconnected');
      if (pc.connectionState === 'connected') refreshRoute(s);
    }
  };
  if (host) bindChannel(s, pc.createDataChannel('noda-2'));
  else pc.ondatachannel = e => {
    if (session !== s || s.channel || e.channel.label !== 'noda-2') return e.channel.close();
    bindChannel(s, e.channel);
  };
  return s;
}
async function copyCode(text, button, field) {
  try {
    await navigator.clipboard.writeText(text);
    const link = button.id === 'share';
    button.replaceChildren(svg('check'), 'Скопировано');
    setTimeout(() => button.replaceChildren(svg(link ? 'share':'copy'), link ? 'Ссылка':'Копировать'), 2600);
  } catch {
    field.value = text;
    field.focus();
    field.select();
    error('Код выделен. Выберите «Копировать» в меню браузера.');
  }
}
function outputCode(s, code, note) {
  $('outgoing').hidden = false;
  $('busy').hidden = true;
  $('output').value = code;
  $('output').onclick = e => e.target.select();
  if (settings.mode === 'local') note = 'Без серверов. Если вы за разными роутерами, выберите «Интернет · STUN» в настройках обоих устройств и начните заново.';
  $('networkNote').hidden = !note;
  $('networkNote').textContent = note;
  $('heading').textContent = s.host ? 'Приглашение в чат' : 'Отправьте ответ';
  $('explain').textContent = s.host
    ? 'Отправьте код собеседнику лично. Он содержит сетевые адреса. Оставьте эту вкладку открытой.'
    : 'Верните этот код создателю чата. Когда он вставит ответ в свою вкладку, чат откроется автоматически.';
  const share = $('share'), copy = $('copy'), field = $('output');
  copy.onclick = () => copyCode(code,copy,field);
  const link = s.host && location.protocol === 'https:' ? location.origin + location.pathname + '#' + code : '';
  if (!navigator.share && !link) share.hidden = true;
  if (!navigator.share && link) share.querySelector('span').textContent = 'Ссылка';
  share.onclick = async () => {
    if (!navigator.share) return copyCode(link,share,field);
    try { await navigator.share(link ? {title:'Noda',url:link} : {text:code}); }
    catch (e) { if (e.name !== 'AbortError' && session === s && !s.opened) error('Скопируйте код и отправьте его вручную.'); }
  };
  if (s.host) setupInput(s);
  else {
    $('pending').hidden = false;
    $('pending').textContent = 'Ждём подключения. Не закрывайте страницу.';
    s.timeout = setTimeout(() => fail(s,'Ответ не принят вовремя. Запросите новое приглашение.'), 180000);
  }
}
async function startSession(invite) {
  let s;
  try {
    s = prepare(!invite, invite);
    $('incoming').hidden = true;
    $('busy').hidden = false;
    $('waiting').textContent = 'Собираем сетевые адреса…';
    const {description, note} = await NodaRTC.describe(s.pc, settings, invite?.description);
    const code = await NodaRTC.encode(s.id, description);
    if (session === s && !s.opened) outputCode(s, code, note);
  } catch (e) {
    if (session !== s && s) return;
    fail(session, e.name === 'Error' ? e.message : 'Не удалось подготовить WebRTC. Проверьте настройки и код собеседника.');
  }
}
function setupInput(s) {
  const form = $('incoming'), input = $('input');
  form.hidden = false;
  $('inputLabel').textContent = s ? 'Ответ собеседника' : 'Приглашение от собеседника';
  $('advice').textContent = s ? '' : 'Принимайте приглашения только от знакомых людей. При прямой связи собеседнику будет виден ваш IP.';
  $('advice').hidden = !!s;
  $('apply').textContent = s ? 'Подключиться' : 'Создать ответ';
  form.onsubmit = async e => {
    e.preventDefault();
    error('');
    const button = $('apply');
    button.disabled = true;
    try {
      const signal = await NodaRTC.decode(input.value, s?.id);
      if (!form.isConnected) return;
      if (settings.mode === 'local' && NodaRTC.candidates(signal.description.sdp).has('relay'))
        return error('В коде есть адрес TURN. Попросите собеседника выбрать «Без серверов» либо смените режим сети.');
      if (!s) return await startSession(signal);
      await s.pc.setRemoteDescription(signal.description);
      if (session === s && !s.opened) waitForConnection(s);
    } catch (e) {
      if (form.isConnected) error(e.name === 'Error' ? e.message : 'Не удалось применить код. Скопируйте его ещё раз.');
    } finally { button.disabled = false; }
  };
}
function connect(host, code = '') {
  show('connect', host ? 'Создаём чат' : 'Ввести код');
  $('retry').onclick = () => { dismiss(); openSettings(); };
  if (host) startSession();
  else {
    setupInput();
    $('input').value = code;
    if (!code) $('input').focus();
  }
}
$('create').onclick = () => connect(true);
$('join').onclick = () => connect(false);
if (location.hash.startsWith('#NODA2.')) {
  const code = location.hash.slice(1,50001);
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
  connect(false, code);
}

function setState(s, reconnecting = false) {
  if (s.closed) return;
  $('state').textContent = reconnecting ? 'Восстанавливаем связь…' : 'В сети · ' + s.route;
  $('state').classList.toggle('warn', reconnecting);
  $('message').disabled = reconnecting;
  $('attach').disabled = reconnecting || !!s.files?.outgoing;
  $('send').disabled = reconnecting || !$('message').value.trim();
}
async function refreshRoute(s) {
  try {
    s.route = await NodaRTC.route(s.pc);
    if (session === s && !s.closed) setState(s, s.pc.connectionState === 'disconnected');
  } catch { /* Some engines do not provide candidate pair statistics. */ }
}
function disconnected(s) {
  if (session !== s || s.closed) return;
  if (!s.opened) return fail(s,'Не удалось установить связь. Проверьте сеть на обоих устройствах. Если прямой путь закрыт, настройте TURN и создайте новый чат.');
  s.closed = true;
  clearTimeout(s.typing);
  s.files?.close();
  s.channel.close();
  s.pc.close();
  $('state').classList.add('warn');
  $('state').textContent = 'Соединение закрыто';
  $('writing').textContent = '';
  $('composer').hidden = true;
  $('backHome').hidden = false;
  for (const meta of s.pending.values()) meta.replaceChildren('Нет подтверждения');
  s.pending.clear();
}
function updateName(name) {
  $('peerName').textContent = name;
  $('initial').textContent = Array.from(name)[0].toUpperCase();
}
function bindChannel(s, wire) {
  const channel = sealedChannel(wire,s.host,()=>NodaRTC.fingerprints(s.pc).join('|'));
  s.channel = channel;
  s.files = new NodaTransfer(channel, (item,mine) => showFile(s,item,mine));
  channel.onclose = channel.onerror = () => disconnected(s);
  channel.onopen = async () => {
    if (session !== s || s.closed) return;
    clearTimeout(s.timeout);
    s.opened = true;
    dismiss();
    $('home').hidden = true;
    $('chat').hidden = false;
    $('backHome').hidden = true;
    $('composer').hidden = false;
    $('writing').textContent = '';
    $('message').value = '';
    $('message').style.height = 'auto';
    $('messages').replaceChildren();
    $('scroll').scrollTop = 0;
    updateName(s.peerName);
    setState(s);
    s.files.send({kind:'hello', name:nickname});
    refreshRoute(s);
    if (matchMedia('(pointer: fine)').matches) $('message').focus();
    try {
      s.prints = NodaRTC.fingerprints(s.pc).join('\n\n');
      s.code = await NodaRTC.safetyCode(s.pc);
      if (session === s && $('fingerprint')) $('fingerprint').textContent = s.code;
    } catch { s.code = 'Код недоступен'; }
  };
  channel.onmessage = ({data}) => {
    if (session !== s || s.closed) return;
    try {
      if (typeof data !== 'string') return s.files.handle(data);
      if (data.length > 26000) throw new Error();
      const p = JSON.parse(data);
      if (!p || typeof p.kind !== 'string') throw new Error();
      switch (p.kind) {
        case 'hello':
          if (typeof p.name !== 'string' || s.named) return;
          s.named = true;
          s.peerName = p.name.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '').slice(0,32).trim() || 'Собеседник';
          updateName(s.peerName);
          break;
        case 'text':
          if (!/^[\da-f]{24}$/.test(p.id) || typeof p.text !== 'string' || p.text.length > 4000) return;
          clearTimeout(s.typing);
          $('writing').textContent = '';
          bubble(false, p.text);
          s.files.send({kind:'ack',id:p.id});
          break;
        case 'ack': {
          const status = s.pending.get(p.id);
          if (!status) return;
          status.replaceChildren(svg('done'));
          status.title = 'Доставлено';
          status.setAttribute('aria-label',status.title);
          s.pending.delete(p.id);
          break;
        }
        case 'typing':
          clearTimeout(s.typing);
          $('writing').textContent = 'Печатает…';
          s.typing = setTimeout(() => $('writing').textContent = '', 2400);
          break;
        case 'leave': disconnected(s); break;
        default: s.files.handle(p);
      }
    } catch { disconnected(s); }
  };
}
function scrollToEnd() {
  $('scroll').scrollTop = $('scroll').scrollHeight;
}
function bubble(mine, text) {
  const box = $('scroll');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  const row = document.createElement('article');
  row.className = 'bubble' + (mine ? ' mine' : '');
  const body = document.createElement('div');
  body.className = 'body';
  body.dir = 'auto';
  body.textContent = text;
  const meta = document.createElement('div');
  meta.className = 'meta';
  const time = new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const status = document.createElement('span');
  status.style.display = 'flex';
  meta.append(time, status);
  row.append(body,meta);
  $('messages').append(row);
  if (mine || atEnd) requestAnimationFrame(scrollToEnd);
  return {body,status};
}
function ready() {
  return session?.channel?.readyState === 'open' && session.pc.connectionState !== 'disconnected' && !session.closed;
}
$('composer').onsubmit = e => {
  e.preventDefault();
  const field = $('message');
  const text = field.value.trim();
  if (!text || !ready()) return;
  const id = NodaRTC.id();
  try { session.files.send({kind:'text',id,text}); }
  catch { return toast('Не удалось отправить сообщение.'); }
  const {status} = bubble(true, text);
  status.append(svg('check'));
  status.title = 'Отправлено';
  status.setAttribute('aria-label',status.title);
  session.pending.set(id, status);
  field.value = '';
  field.style.height = 'auto';
  $('send').disabled = true;
  field.focus();
};
$('message').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (!matchMedia('(pointer: coarse)').matches || e.ctrlKey)) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
};
$('message').oninput = e => {
  const field = e.target;
  field.style.height = 'auto';
  field.style.height = field.scrollHeight + 'px';
  $('send').disabled = !ready() || !field.value.trim();
  if (ready() && field.value && Date.now() - session.lastTyping > 1250) {
    session.lastTyping = Date.now();
    session.files.send({kind:'typing'});
  }
};
function sizeLabel(size) {
  if (size < 1024) return size + ' Б';
  if (size < 1048576) return (size/1024).toFixed(1) + ' КБ';
  return (size/1048576).toFixed(1) + ' МБ';
}
function showFile(s, item, mine) {
  const key = (mine ? 'out' : 'in') + item.id;
  let record = s.assets.get(key);
  if (!record) {
    const {body} = bubble(mine, '');
    const asset = document.createElement('div');
    asset.className = 'asset';
    const name = document.createElement('div');
    name.textContent = item.name;
    const label = document.createElement('small');
    name.append(label);
    asset.append(svg('file'),name);
    body.append(asset);
    const choices = document.createElement('div');
    choices.className = 'pair';
    body.append(choices);
    if (!mine) {
      for (const accept of [true,false]) {
        const button = document.createElement('button');
        button.textContent = accept ? 'Принять' : 'Отклонить';
        button.className = accept ? 'primary' : 'secondary';
        button.onclick = () => {
          if (ready()) s.files.answer(item.id,accept);
          else toast('Нет соединения.');
        };
        choices.append(button);
      }
    }
    record = {asset,label,choices};
    s.assets.set(key,record);
  }
  const {asset,label,choices} = record;
  choices.hidden = item.state !== 'offered';
  const states = {
    offered:'Входящий файл', waiting:'Ждём принятия', rejected:'Отклонено',
    sent:'Отправлено', received:'Принято', delivered:'Доставлено', failed:'Прервано'
  };
  label.textContent = sizeLabel(item.size) + ' · ' + (states[item.state] || (item.percent || 0) + '%');
  if (item.state === 'received') {
    const url = URL.createObjectURL(item.blob);
    s.urls.push(url);
    const link = document.createElement('a');
    link.className = 'button';
    link.href = url;
    link.download = item.name;
    link.title = 'Сохранить файл';
    link.setAttribute('aria-label',link.title);
    link.append(svg('download'));
    asset.append(link);
  }
  if (mine) $('attach').disabled = !!s.files.outgoing || !ready();
  if (['rejected','received','delivered','failed'].includes(item.state)) s.assets.delete(key);
}
$('attach').onclick = () => $('file').click();
$('file').onchange = e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !ready()) return;
  try { session.files.offer(NodaRTC.id(),file); }
  catch (e) { toast(e.message); }
};

$('security').onclick = $('peer').onclick = $('trust').onclick = () => {
  show('safety','Безопасность');
  $('fingerprint').textContent = session.code || 'Вычисляем…';
  $('prints').textContent = session.prints || 'Недоступны';
  $('prints').parentElement.open = !crypto.subtle;
  $('route').textContent = 'Маршрут · ' + session.route + ' · AES-256-GCM + DTLS';
};
function leaveChat() {
  
  dispose();
  dialog.close();
  $('content').replaceChildren();
  $('messages').replaceChildren();
  $('message').value = '';
  $('writing').textContent = '';
  $('peerName').textContent = $('initial').textContent = '';
  $('chat').hidden = true;
  $('home').hidden = false;
}
$('backHome').onclick = $('leave').onclick = () => {
  show('leave', session.closed ? 'Закрыть переписку?' : 'Завершить чат?');
  $('stay').onclick = dismiss;
  $('confirm').onclick = leaveChat;
};
window.addEventListener('pagehide', () => {
  if (session?.opened) leaveChat();
  else if (dialog.open) dismiss();
});
if (document.querySelector('link[rel=manifest]') && 'serviceWorker' in navigator && ['https:','http:'].includes(location.protocol))
  navigator.serviceWorker.register('./sw.js').catch(() => toast('Офлайн-копия недоступна.'));
