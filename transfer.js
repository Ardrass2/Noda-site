/* Ordered DataChannel. Only one binary stream per direction can be active. */
class NodaTransfer {
  static maxSize = 32 * 1024 * 1024;
  static chunkSize = 16 * 1024;
  constructor(channel, update) {
    this.channel = channel;
    this.update = update;
    this.retained = 0;
    this.incoming = this.outgoing = null;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 128 * 1024;
  }
  send(packet) {
    if (this.channel.readyState !== 'open') throw new Error('Нет соединения.');
    this.channel.send(JSON.stringify(packet));
  }
  offer(id, file) {
    if (this.outgoing) throw new Error('Завершите текущую отправку.');
    if (file.size > NodaTransfer.maxSize) throw new Error('Выберите файл размером до 32 МБ.');
    const name = NodaTransfer.fileName(file.name);
    this.send({kind:'file', id, name, size:file.size});
    this.outgoing = {id, name, size:file.size, file, pos:0, state:'waiting'};
    this.update(this.outgoing, true);
  }
  static fileName(name) {
    return name.replace(/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/g, '_').slice(0, 240).trim() || 'file';
  }
  answer(id, accept) {
    const item = this.incoming;
    if (item?.id !== id || item.state !== 'offered') return;
    this.send({kind:accept ? 'accept' : 'reject', id});
    item.state = accept ? 'receiving' : 'rejected';
    if (!accept) this.incoming = null;
    this.update(item, false);
  }
  handle(packet) {
    if (packet instanceof ArrayBuffer) {
      const item = this.incoming;
      if (item?.state !== 'receiving' || !packet.byteLength || packet.byteLength > NodaTransfer.chunkSize ||
          item.pos + packet.byteLength > item.size || item.parts.length >= 2048) throw new Error('Повреждённая передача.');
      item.parts.push(packet);
      item.pos += packet.byteLength;
      this.progress(item, false);
      return;
    }
    const {kind, id, size, name} = packet;
    if (!/^[\da-f]{24}$/.test(id)) return;
    if (kind === 'file') {
      if (this.incoming || typeof name !== 'string' || !Number.isSafeInteger(size) ||
          size < 0 || size > NodaTransfer.maxSize || this.retained + size > 2*NodaTransfer.maxSize) {
        this.send({kind:'reject', id});
        return;
      }
      this.incoming = {id, name:NodaTransfer.fileName(name), size, state:'offered', pos:0, parts:[]};
      this.update(this.incoming, false);
    } else if (kind === 'end' && this.incoming?.id === id) {
      const item = this.incoming;
      if (item.state !== 'receiving' || item.pos !== item.size) throw new Error('Неполный файл.');
      item.blob = new Blob(item.parts, {type:'application/octet-stream'});
      this.retained += item.size;
      item.parts = null;
      item.state = 'received';
      this.incoming = null;
      this.update(item, false);
      this.send({kind:'received', id});
    } else if (kind === 'abort' && this.incoming?.id === id) {
      const item = this.incoming;
      this.incoming = null;
      item.state = 'failed';
      this.update(item, false);
    } else if (this.outgoing?.id === id) {
      const item = this.outgoing;
      if (kind === 'accept' && item.state === 'waiting') {
        item.state = 'sending';
        this.update(item, true);
        this.pump(item);
      } else if ((kind === 'reject' && item.state === 'waiting') ||
                 (kind === 'received' && item.state === 'sent')) {
        item.state = kind === 'reject' ? 'rejected' : 'delivered';
        this.outgoing = null;
        this.update(item, true);
      }
    }
  }
  progress(item, mine) {
    const percent = Math.floor(item.pos*100/item.size);
    if (percent !== item.percent) {
      item.percent = percent;
      this.update(item, mine);
    }
  }
  async pump(item) {
    const ch = this.channel;
    try {
      while (item.pos < item.size && this.outgoing === item) {
        if (ch.bufferedAmount > 512 * 1024) await new Promise((resolve, reject) => {
          function complete(event) {
            ch.removeEventListener('bufferedamountlow', complete);
            ch.removeEventListener('close', complete);
            if (event.type === 'close') reject(new Error('Нет соединения.'));
            else resolve();
          }
          ch.addEventListener('bufferedamountlow', complete);
          ch.addEventListener('close', complete);
        });
        const bytes = await item.file.slice(item.pos, item.pos + NodaTransfer.chunkSize).arrayBuffer();
        if (this.outgoing !== item) return;
        await ch.send(bytes);
        if (this.outgoing !== item) return;
        item.pos += bytes.byteLength;
        this.progress(item, true);
      }
      if (this.outgoing !== item) return;
      this.send({kind:'end', id:item.id});
      item.state = 'sent';
      this.update(item, true);
    } catch {
      if (this.outgoing !== item) return;
      this.outgoing = null;
      item.state = 'failed';
      this.update(item, true);
      if (ch.readyState === 'open') this.send({kind:'abort', id:item.id});
    }
  }
  close() {
    const pair = [this.incoming, this.outgoing];
    this.incoming = this.outgoing = null;
    pair.forEach((item, index) => {
      if (!item) return;
      item.state = 'failed';
      this.update(item, index === 1);
    });
  }
}
if (typeof module !== 'undefined') module.exports = NodaTransfer;
