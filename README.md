# Solar system model

An interactive 3D model of the solar system that runs in a web browser. The Sun, the planets, 466 moons, dwarf planets, 38,000 asteroids, comets and 33 spacecraft stand where they really are on any date from 3000 BC to AD 3000. Zoom in on the Earth and it turns into a map, with satellite pictures, borders, roads and place names, and closer still into streets and buildings.

![The Earth close up, with satellite pictures, borders and place names](docs/earth.jpg)

![Sydney at street level: an aerial photo with the buildings standing on it](docs/street.jpg)

![Saturn with its rings and moons](docs/saturn.jpg)

## Open it

Browsers do not load a page like this straight from a folder, so it needs a small web server. Python has one built in:

```bash
git clone https://github.com/RatJr22/SolarSystem.git
cd SolarSystem
python3 -m http.server 8000
```

Then open <http://localhost:8000> in a browser with WebGL 2 (any recent Chrome, Edge, Firefox or Safari).

To put it online with GitHub Pages, open **Settings → Pages** in this repository, choose **Deploy from a branch**, then **main** and **/ (root)**.

## Getting around

| | Mouse | Touch | Keys |
|---|---|---|---|
| Turn, or move over the ground | drag | drag | arrows |
| Zoom | scroll, double-click | pinch, double-tap | `+` `-` |
| Tilt and turn near the ground | drag with the right button | two fingers up or down, or twist | `Shift` + arrows |
| Go somewhere | click a world or a name | tap it | `/` to search |
| Time | the bar at the bottom | the same | `Space` stops it, `[` `]` change its speed |

Search finds worlds, asteroids and about 271,000 places on Earth. It also takes coordinates, such as `48.86, 2.35`.

## How accurate it is

- Planet positions differ from NASA JPL's long-range ephemeris (DE441) by typically 10 to 40 km between 1900 and 2100, and by up to about 1,400 km for Mars over the full range of dates.
- All 23,962 solar and lunar eclipses in NASA's catalogues from 2000 BC to AD 3000 turn up in the model except two very faint lunar ones.
- "Accuracy and sources" under **Layers** in the page lists what is approximate, such as the clouds and sunspots.

## The map of the Earth

The satellite pictures are cloud-free composites from the European Sentinel-2 satellites, made from pictures taken in 2021.

| Where | Finest detail |
|---|---|
| All land | 594 m per dot |
| Three quarters of the land, where 99.9% of people live | 148 m per dot |
| Large cities, their surroundings and famous places, home to about 1.6 billion people | 37 m per dot |
| The middle of the biggest cities and many well-known sights | 9.3 m per dot |

At 9.3 m you can make out blocks, parks, runways and large buildings, but not cars or single houses. Borders are drawn as OpenStreetMap has them, with disputed ones dashed.

### Street level

From about 5 km up, the page fetches more detail from outside map services as you look around:

- **Streets, buildings and names, everywhere.** They are drawn from OpenStreetMap data, served by [OpenFreeMap](https://openfreemap.org/). Tilt the view and the buildings stand up. Their heights come from OpenStreetMap; where it has none, the page estimates one from the buildings close by.
- **Aerial photos, 9 to 60 cm per dot, in some places.** They come from public mapping offices that offer them to everyone without a key: the United States, France, Spain, Portugal, Belgium, the Netherlands, Luxembourg, Germany, Switzerland, Austria, Czechia, Slovenia, Poland, Estonia, Japan, New South Wales, Québec and Uruguay, and around Helsinki, Gothenburg, Bolzano, Svalbard, Toronto and Rio de Janeiro. About a tenth of the world's people live there. Alaska, Hawaii and Puerto Rico have 2 m per dot.

It needs an internet connection, but no account and no key. A few things to know:

- The map services see the internet address of whoever is looking, and which places they look at up close.
- Anyone can switch it off under **Layers**. To switch it off for everybody, take the line `<meta name="street" content="data/street.json">` out of `index.html`. The page then asks no outside map service.
- The services are listed in `data/street.json`. Those for Luxembourg, Poland, Saxony-Anhalt, Hamburg and Schleswig-Holstein could not be tried out when this was written. Where a service does not answer, the page draws the streets instead.
- The ground is flat: buildings stand up, hills and mountains do not.

![Rome, where the page has no aerial photo: streets and buildings drawn from OpenStreetMap](docs/street-drawn.jpg)

## What is in the folders

| Folder | Contents |
|---|---|
| `js/` | The program, plain JavaScript modules with no build step. `ephemeris.js` works out positions, `render.js` and `shaders.js` draw, `ground.js` and `atlas.js` handle the map of the Earth, `street.js` and `streetwork.js` street level. `lib/` holds the one borrowed piece, Earcut |
| `data/` | Orbits, spins, moons, asteroids, stars, spacecraft paths, place search, and the list of outside map services (`street.json`) |
| `tex/` | Surface maps of the worlds |
| `m/` | The map of the Earth: pictures (`b` to `e`, coarse to fine, several in each file; `index.json` says where each one starts), lines (`l`) and names (`n`) |
| `css/`, `img/` | Styles and small pictures of the worlds |

## Sources and licences

Third-party data and its terms are listed in [LICENSES.txt](LICENSES.txt). Orbits come from NASA JPL, surface maps from NASA and the USGS, satellite pictures of the Earth from ESA WorldCover and Copernicus, and borders, roads and names from © OpenStreetMap contributors. Street level uses OpenFreeMap © OpenMapTiles, data from OpenStreetMap, and the aerial photos of 52 public offices.
