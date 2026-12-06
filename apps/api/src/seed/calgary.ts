export const CALGARY = {
  slug: 'calgary',
  name: 'Calgary',
  province: 'AB',
  country: 'CA',
  timezone: 'America/Edmonton',
  centre: { lat: 51.0447, lng: -114.0719 },
};

/**
 * Development sample venues: well-known public places. Names are real; the
 * addresses and coordinates were entered by hand and are approximate
 * (UNVERIFIED). Real venues come from Google Places once the API key exists.
 * Seeded only with `--dev`, never in staging or prod.
 */
export const DEV_VENUES = [
  { name: "Prince's Island Park", address: '698 Eau Claire Ave SW', lat: 51.0535, lng: -114.0698 },
  { name: 'Shouldice Athletic Park', address: '1515 Home Rd NW', lat: 51.0744, lng: -114.1472 },
  { name: 'Central Memorial Park', address: '1221 2 St SW', lat: 51.0405, lng: -114.0679 },
  { name: 'Calgary Central Library', address: '800 3 St SE', lat: 51.0454, lng: -114.0547 },
  { name: 'Max Bell Centre', address: '1001 Barlow Trail SE', lat: 51.044, lng: -114.012 },
  { name: 'Inglewood Bird Sanctuary', address: '2425 9 Ave SE', lat: 51.04, lng: -114.017 },
  { name: 'Bowness Park', address: '8900 48 Ave NW', lat: 51.098, lng: -114.224 },
  { name: 'Edworthy Park', address: '5050 Spruce Dr SW', lat: 51.061, lng: -114.154 },
  { name: 'Riley Park', address: '800 12 St NW', lat: 51.056, lng: -114.09 },
  { name: 'Prairie Winds Park', address: '223 Castleridge Blvd NE', lat: 51.085, lng: -113.956 },
  { name: 'Genesis Centre', address: '7555 Falconridge Blvd NE', lat: 51.12, lng: -113.95 },
  { name: 'Southland Leisure Centre', address: '2000 Southland Dr SW', lat: 50.964, lng: -114.1 },
  {
    name: 'Fish Creek Park, Bow Valley Ranch',
    address: '15979 Bow Bottom Trail SE',
    lat: 50.917,
    lng: -114.01,
  },
  {
    name: 'Nose Hill Park, 14 Ave NW entrance',
    address: '5620 14 St NW',
    lat: 51.103,
    lng: -114.098,
  },
];
