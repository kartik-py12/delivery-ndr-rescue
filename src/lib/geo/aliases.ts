// Hand-curated knowledge the India Post directory does not carry: cities whose common name differs
// from their district (Bengaluru -> Bengaluru Urban), renamed cities (Gurgaon -> Gurugram,
// Bombay -> Mumbai) and the romanisations Hindi/Tamil script produce for them (लखनऊ -> lakhnau).
// District names must match data/geo/pincodes.json exactly (upper case, as India Post spells them).

export interface CityAlias {
  /** Display name. */
  name: string;
  /** Spellings a customer might use; matched after phonetic folding, so near-misses are covered. */
  aliases: string[];
  /** India Post districts that make up the city. Empty = every district of the state. */
  districts: string[];
  state: string;
}

export const CITY_ALIASES: CityAlias[] = [
  { name: "Mumbai", aliases: ["mumbai", "bombay", "bambai", "mumbay", "mumbai city"], districts: ["MUMBAI", "MUMBAI SUBURBAN"], state: "MAHARASHTRA" },
  { name: "Delhi", aliases: ["delhi", "dilli", "dehli", "delhi ncr", "new delhi"], districts: [], state: "DELHI" },
  { name: "Bengaluru", aliases: ["bengaluru", "bangalore", "bangaluru", "bengalooru", "banglore", "bangalor", "blr"], districts: ["BENGALURU URBAN"], state: "KARNATAKA" },
  { name: "Chennai", aliases: ["chennai", "madras", "chenai", "chinnai"], districts: ["CHENNAI"], state: "TAMIL NADU" },
  { name: "Kolkata", aliases: ["kolkata", "calcutta", "kolkatta", "kalkatta"], districts: ["KOLKATA"], state: "WEST BENGAL" },
  { name: "Hyderabad", aliases: ["hyderabad", "haidrabad", "hydrabad", "haiderabad", "secunderabad", "secundrabad", "sikandrabad"], districts: ["HYDERABAD", "MEDCHAL MALKAJGIRI", "RANGA REDDY"], state: "TELANGANA" },
  { name: "Pune", aliases: ["pune", "poona", "puna"], districts: ["PUNE"], state: "MAHARASHTRA" },
  { name: "Gurugram", aliases: ["gurugram", "gurgaon", "gurgram", "gudgaon", "gurgoan"], districts: ["GURUGRAM"], state: "HARYANA" },
  { name: "Noida", aliases: ["noida", "greater noida", "gautam buddh nagar"], districts: ["GAUTAM BUDDHA NAGAR"], state: "UTTAR PRADESH" },
  { name: "Ahmedabad", aliases: ["ahmedabad", "amdavad", "ahmadabad", "ahemdabad", "ahmdabad"], districts: ["AHMADABAD"], state: "GUJARAT" },
  { name: "Vadodara", aliases: ["vadodara", "baroda"], districts: ["VADODARA"], state: "GUJARAT" },
  { name: "Kochi", aliases: ["kochi", "cochin", "ernakulam"], districts: ["ERNAKULAM"], state: "KERALA" },
  { name: "Thiruvananthapuram", aliases: ["thiruvananthapuram", "trivandrum", "tiruvananthapuram"], districts: ["THIRUVANANTHAPURAM"], state: "KERALA" },
  { name: "Kozhikode", aliases: ["kozhikode", "calicut", "kozhikkode"], districts: ["KOZHIKODE"], state: "KERALA" },
  { name: "Thrissur", aliases: ["thrissur", "trichur"], districts: ["THRISSUR"], state: "KERALA" },
  { name: "Kollam", aliases: ["kollam", "quilon"], districts: ["KOLLAM"], state: "KERALA" },
  { name: "Alappuzha", aliases: ["alappuzha", "alleppey"], districts: ["ALAPPUZHA"], state: "KERALA" },
  { name: "Kannur", aliases: ["kannur", "cannanore"], districts: ["KANNUR"], state: "KERALA" },
  { name: "Mysuru", aliases: ["mysuru", "mysore"], districts: ["MYSURU"], state: "KARNATAKA" },
  { name: "Mangaluru", aliases: ["mangaluru", "mangalore"], districts: ["DAKSHINA KANNADA"], state: "KARNATAKA" },
  { name: "Belagavi", aliases: ["belagavi", "belgaum"], districts: ["BELAGAVI"], state: "KARNATAKA" },
  { name: "Hubballi-Dharwad", aliases: ["hubli", "hubballi", "dharwad"], districts: ["DHARWAD"], state: "KARNATAKA" },
  { name: "Kalaburagi", aliases: ["kalaburagi", "gulbarga"], districts: ["KALABURAGI"], state: "KARNATAKA" },
  { name: "Coimbatore", aliases: ["coimbatore", "kovai", "koyambuthur", "koyambattur", "koyambatur", "koyambutthur", "koyambuttur"], districts: ["COIMBATORE"], state: "TAMIL NADU" },
  { name: "Tiruchirappalli", aliases: ["tiruchirappalli", "trichy", "tiruchi", "thiruchi", "tiruchirapalli", "thiruchirappalli", "thiruchchi"], districts: ["TIRUCHIRAPPALLI"], state: "TAMIL NADU" },
  { name: "Thoothukudi", aliases: ["thoothukudi", "tuticorin", "thoothukkudi"], districts: ["TUTICORIN"], state: "TAMIL NADU" },
  { name: "Ooty", aliases: ["ooty", "udhagamandalam", "nilgiris"], districts: ["THE NILGIRIS"], state: "TAMIL NADU" },
  { name: "Puducherry", aliases: ["puducherry", "pondicherry", "pondy"], districts: [], state: "PUDUCHERRY" },
  { name: "Prayagraj", aliases: ["prayagraj", "allahabad", "ilahabad"], districts: ["PRAYAGRAJ"], state: "UTTAR PRADESH" },
  { name: "Varanasi", aliases: ["varanasi", "banaras", "benares", "kashi", "banaras city"], districts: ["VARANASI"], state: "UTTAR PRADESH" },
  { name: "Lucknow", aliases: ["lucknow", "lakhnau", "lakhnow", "lucknau"], districts: ["LUCKNOW"], state: "UTTAR PRADESH" },
  { name: "Kanpur", aliases: ["kanpur", "cawnpore"], districts: ["KANPUR NAGAR"], state: "UTTAR PRADESH" },
  { name: "Visakhapatnam", aliases: ["visakhapatnam", "vizag", "vishakhapatnam", "visakhapatanam", "waltair"], districts: ["VISAKHAPATANAM"], state: "ANDHRA PRADESH" },
  { name: "Vijayawada", aliases: ["vijayawada", "bezawada", "vijaywada"], districts: ["NTR", "KRISHNA"], state: "ANDHRA PRADESH" },
  { name: "Mohali", aliases: ["mohali", "sas nagar", "sahibzada ajit singh nagar"], districts: ["S.A.S NAGAR"], state: "PUNJAB" },
  { name: "Jalandhar", aliases: ["jalandhar", "jullundur", "jalandar"], districts: ["JALANDHAR"], state: "PUNJAB" },
  { name: "Bhubaneswar", aliases: ["bhubaneswar", "bhubaneshwar", "bhuvaneshwar"], districts: ["KHORDHA"], state: "ODISHA" },
  { name: "Guwahati", aliases: ["guwahati", "gauhati"], districts: ["KAMRUP METRO"], state: "ASSAM" },
  { name: "Shimla", aliases: ["shimla", "simla"], districts: ["SHIMLA"], state: "HIMACHAL PRADESH" },
  { name: "Panaji", aliases: ["panaji", "panjim"], districts: ["NORTH GOA"], state: "GOA" },
];

/** Common short forms and old names of states/UTs -> India Post state name. */
export const STATE_ALIASES: Record<string, string> = {
  up: "UTTAR PRADESH",
  "uttar pradesh": "UTTAR PRADESH",
  mp: "MADHYA PRADESH",
  mh: "MAHARASHTRA",
  ka: "KARNATAKA",
  tn: "TAMIL NADU",
  dl: "DELHI",
  ncr: "DELHI",
  "new delhi": "DELHI",
  hr: "HARYANA",
  pb: "PUNJAB",
  wb: "WEST BENGAL",
  bengal: "WEST BENGAL",
  ap: "ANDHRA PRADESH",
  andhra: "ANDHRA PRADESH",
  ts: "TELANGANA",
  tg: "TELANGANA",
  kl: "KERALA",
  gj: "GUJARAT",
  rj: "RAJASTHAN",
  br: "BIHAR",
  od: "ODISHA",
  or: "ODISHA",
  orissa: "ODISHA",
  jh: "JHARKHAND",
  cg: "CHHATTISGARH",
  ct: "CHHATTISGARH",
  uk: "UTTARAKHAND",
  uttaranchal: "UTTARAKHAND",
  hp: "HIMACHAL PRADESH",
  himachal: "HIMACHAL PRADESH",
  jk: "JAMMU AND KASHMIR",
  "j and k": "JAMMU AND KASHMIR",
  "jammu kashmir": "JAMMU AND KASHMIR",
  kashmir: "JAMMU AND KASHMIR",
  as: "ASSAM",
  pondicherry: "PUDUCHERRY",
  py: "PUDUCHERRY",
  "daman and diu": "THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU",
  "dadra and nagar haveli": "THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU",
  "andaman": "ANDAMAN AND NICOBAR ISLANDS",
};
