"""The cities that tools/fetch_city.py and tools/build_osm_city.py make. Metres are counted from `centre`, x east, z south."""
FAR = 5200  # m either way that hills and water are known

# colours are sRGB; a style number is one of those src/world/facade.ts knows
CITIES = {
    'san-francisco': {
        'centre': (-122.4045, 37.7935),
        'start': (-122.406475, 37.79777), 'look': (-122.4028, 37.7952),  # Columbus Avenue, which runs at the pyramid
        'storey': 3.5, 'roofs': 9, 'block': (147, 105),
        'flat_below': None,
        # share of the way from the middle of the street to the walls that is road, and least and most half width, m
        'roads': {'trunk': (0.6, 5.5, 10), 'primary': (0.6, 5.5, 9.5), 'secondary': (0.6, 4.6, 8), 'tertiary': (0.6, 4.4, 7),
                  'residential': (0.6, 3.6, 6.4), 'unclassified': (0.6, 3.2, 6), 'living_street': (0.6, 2.6, 4), 'service': (0.6, 1.9, 2.8)},
        'low': [((214, 205, 186), 7), ((198, 190, 174), 7), ((226, 202, 140), 7), ((150, 176, 200), 7), ((206, 180, 146), 7), ((158, 184, 150), 7),
                ((226, 178, 166), 7), ((170, 169, 163), 9), ((150, 92, 70), 3), ((166, 110, 84), 3), ((222, 217, 205), 7), ((176, 160, 138), 2)],
        'mid': [((200, 190, 170), 7), ((186, 176, 158), 7), ((150, 96, 74), 2), ((172, 166, 154), 9), ((208, 202, 188), 7), ((120, 128, 132), 10), ((160, 120, 92), 7)],
        'high': [((198, 190, 176), 7), ((176, 168, 154), 7), ((124, 106, 94), 9), ((208, 204, 196), 9), ((70, 66, 62), 7), ((110, 130, 142), 10), ((96, 118, 128), 10), ((138, 150, 154), 10)],
    },
    'taipei': {
        'centre': (121.5630, 25.0372),
        'start': (121.56345, 25.03655), 'look': (121.56465, 25.0336),  # the square south of the city hall, to the tall tower
        'storey': 3.3, 'roofs': 14, 'block': (190, 120),
        'flat_below': 14,  # m: the survey saw roofs, so what stands out of the plain below this is levelled
        'roads': {'trunk': (0.62, 6, 12), 'primary': (0.62, 6, 12), 'secondary': (0.62, 5, 10), 'tertiary': (0.62, 4, 8),
                  'residential': (0.66, 2.6, 5.5), 'unclassified': (0.66, 2.6, 5.5), 'living_street': (0.66, 2.2, 4), 'service': (0.62, 1.7, 2.8)},
        'low': [((176, 170, 158), 20), ((192, 187, 175), 20), ((168, 151, 133), 20), ((186, 160, 140), 20), ((152, 148, 141), 9), ((204, 198, 186), 20),
                ((158, 130, 114), 20), ((182, 186, 183), 9), ((164, 160, 146), 9), ((144, 138, 126), 20)],
        'mid': [((188, 180, 166), 20), ((170, 150, 130), 20), ((198, 194, 186), 9), ((150, 122, 106), 20), ((166, 168, 166), 9), ((112, 124, 128), 10), ((180, 164, 146), 20)],
        'high': [((104, 126, 136), 10), ((124, 140, 144), 10), ((196, 190, 178), 20), ((92, 108, 116), 10), ((172, 162, 148), 9), ((148, 132, 118), 20)],
    },
}

# The whole main island, made by tools/build_island.py in tiles that the game loads round the player
ISLAND = {
    'singapore': {
        'centre': (103.8198, 1.3521),
        'box': (103.596, 1.212, 104.048, 1.478),  # west, south, east, north: Tuas to Changi, Sentosa to Woodlands
        'island': 'Singapore Island',  # the name of its land in Overture's land table
        'start': (103.85155, 1.28495), 'look': (103.8590, 1.2834),  # Raffles Place, to Marina Bay Sands
        'storey': 3.0, 'roofs': 30, 'block': (160, 120),
        'flat_below': 12,
        'roads': {'trunk': (0.62, 6, 12), 'primary': (0.62, 5.5, 11), 'secondary': (0.62, 4.6, 9), 'tertiary': (0.62, 4, 7.5),
                  'residential': (0.62, 3, 5.5), 'unclassified': (0.62, 3, 5.5), 'living_street': (0.62, 2.4, 4), 'service': (0.62, 1.8, 2.8)},
        'low': [((214, 208, 194), 9), ((226, 220, 206), 20), ((196, 188, 170), 20), ((230, 214, 186), 9), ((186, 192, 190), 9), ((206, 178, 150), 20),
                ((222, 222, 214), 9), ((176, 170, 160), 20), ((214, 196, 166), 9), ((198, 206, 200), 20)],
        # HDB blocks: pale walls with a coloured band, by town
        'hdb': [((228, 224, 212), 20), ((222, 214, 196), 20), ((214, 222, 218), 20), ((230, 216, 196), 20), ((216, 210, 222), 20), ((226, 206, 186), 20),
                ((208, 218, 206), 20), ((224, 224, 224), 20)],
        'mid': [((214, 210, 200), 20), ((196, 190, 178), 9), ((112, 132, 140), 10), ((222, 218, 208), 20), ((176, 170, 160), 9), ((150, 168, 176), 10)],
        'high': [((104, 128, 140), 10), ((126, 146, 156), 10), ((92, 112, 124), 10), ((200, 198, 190), 9), ((150, 164, 170), 10), ((176, 172, 162), 9)],
    },
}
