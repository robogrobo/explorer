# Webcam Explorer

Discover places through large webcam images: browse at random, by country and region, or around a pin on the map, look back through a webcam's history, see where it is on a mini map, get ideas for the area, open the spot in Apple Maps, and keep a list of travel destinations.

The app is `index.html`, `app.js` and `style.css`, with no build step. A Content Security Policy in `index.html` lists the hosts it may use. It needs a free [Windy Webcams API key](https://api.windy.com/keys) whose allowed domains include the address the page is served from. The key is entered in the page and stored only in that browser.

Webcams provided by [windy.com](https://www.windy.com/). Mini map by [OpenFreeMap](https://openfreemap.org/) with [OpenStreetMap](https://www.openstreetmap.org/copyright) data, drawn by [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js), which is included in `vendor` under its own licence. Places and travel guides come from [Wikipedia](https://en.wikipedia.org/) and [Wikivoyage](https://en.wikivoyage.org/).
