export const PINCODES_FORMAT = "dellivery-pincodes/1";

/** On-disk shape of data/geo/pincodes.json (see data/geo/SOURCE.md). */
export interface PincodeFile {
  format: typeof PINCODES_FORMAT;
  snapshot: string;
  source: string;
  states: string[];
  /** [display name, index into states] */
  districts: Array<[string, number]>;
  /** [pincode, index into districts, "Tname|Tname|..."] with T = H | S | B (office type) */
  rows: Array<[string, number, string]>;
}

export type PlaceKind = "locality" | "district" | "city";

export interface PincodeInfo {
  pincode: string;
  localities: string[];
  district: string;
  state: string;
}

export interface Place {
  name: string;
  kind: PlaceKind;
  district: string;
  state: string;
  /** Best first: head/sub offices before branch offices. */
  pincodes: string[];
  /** 0..~1.4; matching quality plus context (customer's current city/state) boosts. */
  score: number;
}

export interface PincodeCandidate {
  pincode: string;
  locality: string;
  district: string;
  state: string;
}

export interface PincodeSuggestion {
  /** The place as the customer wrote it (the mention that matched). */
  place: string;
  /** What it matched in the directory. */
  matched: { name: string; kind: PlaceKind; district: string; state: string; score: number };
  /** At most 3, best first. Always confirm with the customer before using one. */
  candidates: PincodeCandidate[];
  /**
   * True when the place is a whole city/district (many pincodes): ask for the locality or the
   * pincode rather than offering these as the likely answer.
   */
  needsLocality: boolean;
  /** How many pincodes the matched place spans. */
  totalPincodes: number;
  /**
   * Where the matched place is relative to the customer's current address (ctx): a place in another
   * state deserves a "did you move?" check. null when no current city/state was given or resolved.
   */
  relationToCurrent: "same_district" | "same_state" | "other_state" | null;
}

export interface SearchContext {
  /** The customer's current address city (free text; aliases and misspellings are fine). */
  city?: string;
  /** The customer's current address state (free text or abbreviation). */
  state?: string;
}
