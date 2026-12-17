/* A complete, non-trickle ICE exchange fits in two messages sent out of band. */
const NodaRTC = (() => {
  const maxSDP = 32768;
  const encoder = new TextEncoder();
  const invalid = () => new Error('Код повреждён или неполный. Скопируйте его целиком.');
  const id = () => Array.from(crypto.getRandomValues(new Uint8Array(12)),
    b => b.toString(16).padStart(2, '0')).join('');

  async function transform(bytes, stream) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const out = new Uint8Array(maxSDP);
    let pos = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return out.subarray(0, pos);
      if (pos + value.length > out.length) {
        await reader.cancel();
        throw invalid();
      }
      out.set(value, pos);
      pos += value.length;
    }
  }

  async function encode(sid, {type, sdp}) {
    let bytes = encoder.encode(sdp);
    if (bytes.length > maxSDP) throw invalid();
    const compressed = typeof CompressionStream === 'function';
    if (compressed) bytes = await transform(bytes, new CompressionStream('gzip'));
    const payload = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-')
      .replaceAll('/', '_').replace(/=+$/, '');
    return ['NODA2', type === 'offer' ? 'O' : 'A', sid, compressed ? 'Z' : 'R', payload].join('.');
  }

  async function decode(input, expectedID) {
    if (input.length > 50000) throw invalid();
    const code = input.trim().split('#').pop().replace(/\s/g, '');
    const m = /^NODA2\.([OA])\.([a-f0-9]{24})\.([ZR])\.([\w-]+)$/.exec(code);
    if (!m) throw invalid();
    const [, role, sid, format, payload] = m;
    const type = role === 'O' ? 'offer' : 'answer';
    if (expectedID && type !== 'answer') throw new Error('Это приглашение. Вставьте ответ собеседника.');
    if (!expectedID && type !== 'offer') throw new Error('Это ответ. Вставьте его в исходную вкладку, где создан чат.');
    if (expectedID && sid !== expectedID) throw new Error('Ответ относится к другому приглашению.');
    if (format === 'Z' && typeof DecompressionStream !== 'function')
      throw new Error('Для этого кода нужен современный браузер. Обновите Chrome или Firefox.');
    try {
      let bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
      if (format === 'Z') bytes = await transform(bytes, new DecompressionStream('gzip'));
      const sdp = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
      const media = sdp.match(/^m=.*$/gm);
      if (bytes.length > maxSDP || !sdp.startsWith('v=0\r\n') || sdp.includes('\0') ||
          media?.length !== 1 || !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0]) ||
          !/^a=ice-ufrag:/m.test(sdp) || !/^a=ice-pwd:/m.test(sdp) ||
          !/^a=fingerprint:sha-256 (?:[\da-f]{2}:){31}[\da-f]{2}$/im.test(sdp)) throw invalid();
      return {sid, description:{type, sdp}};
    } catch { throw invalid(); }
  }

  // Accept a provider's RTCIceServer, array, or RTCConfiguration. Never import
  // settings from invites, and never reuse one provider's password on another.
  function parseTurn(text) {
    try {
      if (text.length > 32768) throw invalid();
      const config = JSON.parse(text);
      const entries = [config.iceServers || config].flat();
      for (const entry of entries) {
        const urls = [entry.urls].flat().filter(url => typeof url === 'string' && /^turns?:/i.test(url));
        if (!urls.length || typeof entry.username !== 'string' || typeof entry.credential !== 'string') continue;
        const result = {mode:'turn', urls:urls.join('\n'), username:entry.username, credential:entry.credential};
        configuration(result);
        return result;
      }
    } catch { /* Handled below. */ }
    throw new Error('В JSON нужна запись TURN с urls, username и credential.');
  }

  function configuration({mode, urls = '', username = '', credential = '', only = false}) {
    const iceServers = [];
    const relay = mode === 'turn' && only;
    if (mode === 'turn') {
      const list = urls.trim().split(/[\s,]+/);
      if (list.length > 6 || list.some(u => !/^turns?:(?:[\w.-]+|\[[0-9a-f:]+\])(?::\d{1,5})?(?:\?transport=(?:tcp|udp))?$/i.test(u)))
        throw new Error('Укажите адрес TURN, например turns:relay.example.org:443?transport=tcp');
      if (!username.trim() || !credential) throw new Error('Введите имя и пароль от провайдера TURN.');
      iceServers.push({urls:list, username:username.trim(), credential});
    }
    if (mode !== 'local' && !relay)
      iceServers.push({urls:['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']});
    return {iceServers, iceTransportPolicy:relay ? 'relay' : 'all'};
  }

  function peer(settings) {
    if (!globalThis.crypto?.subtle) throw new Error('Для шифрования нужен Web Crypto. Используйте HTTPS или откройте файл в полноценном браузере.');
    if (!globalThis.RTCPeerConnection)
      throw new Error('Нужен WebRTC. Откройте Noda в Chrome или Firefox.');
    const config = configuration(settings);
    try { return new RTCPeerConnection(config); }
    catch { throw new Error('Браузер отклонил параметры WebRTC. Проверьте адреса и доступность WebRTC.'); }
  }

  function gather(pc, timeout) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(finish, timeout);
      function check() {
        if (pc.iceGatheringState === 'complete' || pc.signalingState === 'closed') finish();
      }
      function finish() {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', check);
        pc.removeEventListener('signalingstatechange', check);
        resolve();
      }
      pc.addEventListener('icegatheringstatechange', check);
      pc.addEventListener('signalingstatechange', check);
    });
  }

  function candidates(sdp) {
    return new Set(Array.from(sdp.matchAll(/^a=candidate:.*? typ (\w+)/gm), m => m[1]));
  }

  async function describe(pc, settings, offer) {
    if (offer) await pc.setRemoteDescription(offer);
    await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
    await gather(pc, settings.mode === 'turn' ? 12000 : 6000);
    const description = pc.localDescription;
    if (!description || pc.signalingState === 'closed') throw new Error('Соединение закрыто.');
    const types = candidates(description.sdp);
    if (settings.mode === 'turn' && settings.only && !types.has('relay'))
      throw new Error('TURN не выдал адрес. Проверьте реквизиты, порт и доступ к сети.');
    if (!types.size) throw new Error('Нет сетевых адресов WebRTC. Проверьте сеть и разрешения браузера.');
    let note = '';
    if (settings.mode === 'turn' && !types.has('relay'))
      note = 'TURN недоступен. Возможна только прямая связь.';
    else if (settings.mode !== 'local' && !types.has('srflx') && !types.has('relay'))
      note = 'STUN не вернул внешний адрес. Связь между разными сетями может не пройти.';
    return {description, types, note};
  }

  function fingerprints(pc) {
    return [pc.localDescription, pc.remoteDescription].map(({sdp}) =>
      sdp.match(/^a=fingerprint:sha-256 ([0-9a-f:]+)/im)[1].toUpperCase()).sort();
  }
  async function safetyCode(pc) {
    const prints = fingerprints(pc);
    if (!crypto.subtle) return 'Сверьте полные отпечатки ниже';
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(prints.join('|'))));
    return Array.from(hash.slice(0, 8), b => b.toString(16).padStart(2, '0'))
      .join('').toUpperCase().match(/.{4}/g).join(' ');
  }

  async function route(pc) {
    const report = await pc.getStats();
    let pair;
    for (const stat of report.values()) {
      if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        pair = report.get(stat.selectedCandidatePairId);
        break;
      }
      if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') pair = stat;
    }
    if (!pair) return 'WebRTC';
    const local = report.get(pair.localCandidateId), remote = report.get(pair.remoteCandidateId);
    if ([local, remote].some(c => c?.candidateType === 'relay')) return 'Через TURN';
    return local && remote ? 'Напрямую' : 'WebRTC';
  }

  return {id, encode, decode, parseTurn, configuration, peer, describe, fingerprints, safetyCode, route, candidates};
})();
if (typeof module !== 'undefined') module.exports = NodaRTC;
