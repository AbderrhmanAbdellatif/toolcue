/** The number of fields of a tool, see `Field`. */
export const FIELDS = 6;
/** The list that has no tool. */
export const NONE = -1;

const MOST_COUNTED = 65_535;

/**
 * Lists of the tools that have a word, with how often each field of a tool has it.
 *
 * There is a list for each word and for each two neighboring words, so there are many, and most
 * of them are short. All of them share a few blocks of numbers. A list is the place of its
 * newest tool, which leads to the one before.
 */
export class Postings {
  #slots = new Int32Array(256);
  #others = new Int32Array(256);
  #counts = new Uint16Array(256 * FIELDS);
  #used = 0;
  #free = NONE;

  /**
   * Counts a word in a field of the tool that is being added, and returns the list. It is
   * another one than before if the word is new to the tool.
   */
  count(list: number, slot: number, field: number): number {
    const place = list !== NONE && this.#slots[list] === slot ? list : this.#put(slot, list);
    const at = place * FIELDS + field;
    if (this.#counts[at]! < MOST_COUNTED) this.#counts[at]! += 1;
    return place;
  }

  /** The list without a tool. */
  without(list: number, slot: number): number {
    let before = NONE;
    let place = list;
    while (place !== NONE && this.#slots[place] !== slot) {
      before = place;
      place = this.#others[place]!;
    }
    if (place === NONE) return list;
    const other = this.#others[place]!;
    this.#others[place] = this.#free;
    this.#free = place;
    if (before === NONE) return other;
    this.#others[before] = other;
    return list;
  }

  /** The tools of a list, each with the place of its counts. */
  read(list: number): { readonly slots: Int32Array; readonly places: Int32Array } {
    let size = 0;
    for (let place = list; place !== NONE; place = this.#others[place]!) size += 1;
    const slots = new Int32Array(size);
    const places = new Int32Array(size);
    for (let place = list, at = 0; at < size; place = this.#others[place]!, at++) {
      slots[at] = this.#slots[place]!;
      places[at] = place;
    }
    return { slots, places };
  }

  /** How often a field has the word. */
  counted(place: number, field: number): number {
    return this.#counts[place * FIELDS + field]!;
  }

  #put(slot: number, list: number): number {
    let place = this.#free;
    if (place === NONE) {
      place = this.#used++;
      if (place === this.#slots.length) this.#grow();
    } else {
      this.#free = this.#others[place]!;
      this.#counts.fill(0, place * FIELDS, (place + 1) * FIELDS);
    }
    this.#slots[place] = slot;
    this.#others[place] = list;
    return place;
  }

  #grow(): void {
    const size = this.#slots.length * 2;
    const [slots, others, counts] = [this.#slots, this.#others, this.#counts];
    this.#slots = new Int32Array(size);
    this.#slots.set(slots);
    this.#others = new Int32Array(size);
    this.#others.set(others);
    this.#counts = new Uint16Array(size * FIELDS);
    this.#counts.set(counts);
  }
}
