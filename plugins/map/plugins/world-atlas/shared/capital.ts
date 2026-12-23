/** A country's capital, by the country's name in `capitals.json`. */
export interface Capital {
  readonly name: string;
  /** [longitude, latitude] */
  readonly at: readonly [number, number];
}
