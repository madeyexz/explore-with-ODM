// The cities to choose from. The page's address says which one is on: ?city=taipei. Without one the page asks.
export interface City {
  id: string; name: string; map: string;
  places: readonly (readonly [name: string, x: number, z: number])[]; // named on the map, in the map file's metres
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
