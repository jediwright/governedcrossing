// The connection between the phone and the Mac, used by both sides.
// It carries sync messages over ordinary web requests, and resends anything
// the other side hasn't confirmed.
import { NetworkAdapter, cbor } from '@automerge/automerge-repo';

export const encode = (value) => cbor.encode(value);
export const decode = (bytes) => cbor.decode(new Uint8Array(bytes));

export class LinkAdapter extends NetworkAdapter {
  outbox = []; // [{ n, m }], kept until the other side says it has them
  #sent = 0;
  #received = 0;
  #connected = false;
  onQueued = () => {};

  isReady() { return true; }
  whenReady() { return Promise.resolve(); }
  connect(peerId) { this.peerId = peerId; this.#connected = true; }
  disconnect() { this.#connected = false; }
  send(message) {
    if (!this.#connected) return;
    this.outbox.push({ n: ++this.#sent, m: message });
    this.onQueued();
  }
  introduce(peerId) { this.emit('peer-candidate', { peerId, peerMetadata: {} }); }
  /** Everything not yet confirmed, plus how much has arrived here. */
  packet() { return { got: this.#received, items: this.outbox.slice(0, 200) }; }
  /** Takes the other side's packet. Repeats are ignored and order is kept. */
  accept({ got, items }) {
    this.outbox = this.outbox.filter((x) => x.n > got);
    for (const { n, m } of items) {
      if (n !== this.#received + 1) continue;
      this.#received = n;
      if (this.#connected) this.emit('message', m);
    }
  }
}
