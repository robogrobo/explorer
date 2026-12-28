# Webcam Explorer

Discover places through large webcam images: browse at random or by country and region, look back through a webcam's history, then open the spot in Apple Maps or Google Maps.

The app is `index.html`, `app.js` and `style.css`, with no build step. A Content Security Policy in `index.html` lists the hosts it may use. It needs a free [Windy Webcams API key](https://api.windy.com/keys) whose allowed domains include the address the page is served from. The key is entered in the page and stored only in that browser.

Webcams provided by [windy.com](https://www.windy.com/).
