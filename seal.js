// Ordered reliable DataChannel. Only the ephemeral public key precedes AEAD.
function sealedChannel(wire, host, binding) {
  const subtle = crypto.subtle, utf8 = new TextEncoder();
  const curve = {name:'ECDH', namedCurve:'P-256'};
  const pair = subtle.generateKey(curve, false, ['deriveBits']);
  let tx, rx, sent = 0, received = 0, stopped = false;
  let outbound = Promise.resolve(), inbound = Promise.resolve();
  function nonce(counter) {
    if (counter >= 2 ** 32) throw new Error('Key exhausted');
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setUint32(8,counter);
    return iv;
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    tx = rx = null;
    wire.close();
    channel.onclose?.();
  }
  const channel = {
    get readyState() { return stopped ? 'closed' : tx ? wire.readyState : 'connecting'; },
    get bufferedAmount() { return wire.bufferedAmount; },
    set bufferedAmountLowThreshold(n) { wire.bufferedAmountLowThreshold = n; },
    addEventListener: wire.addEventListener.bind(wire),
    removeEventListener: wire.removeEventListener.bind(wire),
    close: stop,
    send(value) {
      if (channel.readyState !== 'open') throw new Error('Нет защищённого соединения.');
      outbound = outbound.then(async () => {
        if (stopped) return;
        const text = typeof value === 'string';
        const bytes = text ? utf8.encode(value) : new Uint8Array(value);
        const frame = new Uint8Array(1+bytes.length);
        frame[0] = Number(text);
        frame.set(bytes,1);
        const encrypted = await subtle.encrypt({name:'AES-GCM',iv:nonce(sent++)},tx,frame);
        if (!stopped) wire.send(encrypted);
      }).catch(stop);
      return outbound;
    }
  };
  wire.binaryType = 'arraybuffer';
  wire.onclose = wire.onerror = stop;
  let announced = false;
  function announce() {
    if (announced) return;
    announced = true;
    pair.then(keys => subtle.exportKey('raw',keys.publicKey))
      .then(bytes => wire.send(bytes)).catch(stop);
  }
  wire.onopen = announce;
  if (wire.readyState === 'open') announce();
  wire.onmessage = ({data}) => {
    inbound = inbound.then(async () => {
      if (stopped) return;
      if (!(data instanceof ArrayBuffer) || data.byteLength>32768) throw new Error('Invalid frame');
      if (!rx) {
        if (data.byteLength !== 65) throw new Error('Invalid public key');
        const remote = await subtle.importKey('raw',data,curve,false,[]);
        const bits = await subtle.deriveBits({name:'ECDH',public:remote},(await pair).privateKey,256);
        const master = await subtle.importKey('raw',bits,'HKDF',false,['deriveKey']);
        new Uint8Array(bits).fill(0);
        const salt = await subtle.digest('SHA-256',utf8.encode(binding()));
        const derive = (direction,use) => subtle.deriveKey(
          {name:'HKDF',hash:'SHA-256',salt,info:utf8.encode('Noda2/'+direction)},
          master,{name:'AES-GCM',length:256},false,[use]);
        const keys = await Promise.all([derive(host?'A':'B','encrypt'),derive(host?'B':'A','decrypt')]);
        if (stopped) return;
        [tx,rx] = keys;
        channel.onopen?.();
        return;
      }
      const clear = new Uint8Array(await subtle.decrypt({name:'AES-GCM',iv:nonce(received++)},rx,data));
      if (clear[0] > 1 || !clear.length) throw new Error('Invalid frame');
      if (!stopped) channel.onmessage?.({data:clear[0] ? new TextDecoder('utf-8',{fatal:true}).decode(clear.subarray(1)) : clear.buffer.slice(1)});
    }).catch(stop);
  };
  return channel;
}
if (typeof module !== 'undefined') module.exports = sealedChannel;
