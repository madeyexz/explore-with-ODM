// The cities to choose from. The page's address says which one is on: ?city=taipei. Without one the page asks.
export interface City {
  id: string; name: string; map: string;
  /** Too big to load at once: public/city/<map>/ holds tiles that load round the player (src/world/island.ts). */
  island?: true;
  /** Named on the map, in the map file's metres; on an island's, only once it is enlarged `zoom` times. */
  places: readonly (readonly [name: string, x: number, z: number, zoom?: number])[];
}

export const CITIES: readonly City[] = [
  {
    id: 'new-york', name: 'New York', map: 'midtown',
    places: [['Empire State Building', 1203, -2803], ['Chrysler Building', 2072, -3166], ['Grand Central', 1920, -3280], ['Bryant Park', 1405, -3381], ['Times Square', 1220, -3869],
      ['Rockefeller Center', 1730, -3983], ['Central Park', 2147, -4891], ['Madison Square Garden', 554, -3036]],
  },
  {
    id: 'san-francisco', name: 'San Francisco', map: 'san-francisco',
    places: [['Transamerica Pyramid', 151, -185], ['Salesforce Tower', 667, 413], ['Coit Tower', -117, -985], ['Ferry Building', 950, -222], ['Chinatown', -290, -67],
      ['Washington Square', -487, -816], ['Nob Hill', -501, 122], ['Union Square', -266, 618], ['Yerba Buena Gardens', 181, 975]],
  },
  {
    id: 'taipei', name: 'Taipei', map: 'taipei',
    places: [['Taipei 101', 183, 391], ['City Hall', 143, -35], ['Sun Yat-sen Memorial Hall', -273, -311], ['Taipei Dome', -348, -573], ['Songshan Creative Park', -218, -753],
      ['Elephant Mountain', 950, 900], ['Tonghua Night Market', -878, 765]],
  },
  {
    id: 'singapore', name: 'Singapore', map: 'singapore', island: true,
    places: [['Marina Bay', 4300, 7300], ['Marina Bay Sands', 4585, 7596, 6], ['Gardens by the Bay', 4875, 7795, 6], ['Merlion', 3862, 7221, 6], ['Esplanade', 3973, 6889, 6], ['Singapore Flyer', 4819, 6944, 6],
      ['Raffles Place', 3528, 7530, 6], ['Chinatown', 2727, 7574, 3], ['Orchard Road', 1335, 5230], ['Little India', 3561, 5031, 3], ['Sentosa', 378, 11356], ['Toa Payoh', 3094, 1968],
      ['Ang Mo Kio', 2849, -1880], ['MacRitchie Reservoir', 267, 829], ['Bukit Timah Hill', -4830, -221], ['Jurong East', -8625, 2123], ['Jurong West', -12631, 1293],
      ['Tuas', -20010, 3549], ['Woodlands', -3706, -9521], ['Punggol', 9170, -5772], ['Tampines', 13889, -210], ['Bedok', 11964, 3151], ['East Coast Park', 12084, 5200],
      ['Changi Airport', 18863, -786]],
  },
];

export function chosenCity(): City | undefined {
  const id = new URLSearchParams(location.search).get('city');
  return CITIES.find((c) => c.id === id);
}

/** The page's address with another city. */
export function addressOf(city: City): string {
  const at = new URL(location.href);
  at.searchParams.set('city', city.id);
  return at.pathname + at.search;
}
