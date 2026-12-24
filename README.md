# pintdex
Repo used to score Guiness ratings

**Every pint. Every pub. Every score.**

Pintdex is a personal, read-only Guinness journal. It is a static site that reads `data/ratings.json` when it opens and works out every average, ranking and chart from it.

Once GitHub Pages is on, the site is at <https://binnall.github.io/pintdex/>.

## Managing ratings

There are no forms in the app. Ask Claude, with this repository connected:

> Add a pint at [pub], [town], today. Appearance 9, taste 8.5, drinking experience 9. £5.50. Great dome.

> Change the taste score for my last pint at [pub] to 8.

> Delete the pint I had at [pub] on 3 March.

Claude follows [CLAUDE.md](CLAUDE.md): it checks the details, asks about anything missing, validates the file and commits it. The site usually updates within a couple of minutes. Reopen or refresh it to see the change.

Each pint needs a pub, a location, a date and three scores from 0 to 10 in steps of 0.5. Price, notes and a photo are optional. Claude checks each new pub and looks up its coordinates so it appears on the map.

## How the figures work

| Figure | Method |
| --- | --- |
| Overall rating | Mean of appearance, taste and drinking experience |
| Pub average | Mean of the overall ratings of its pints |
| Visits | Number of different days with a pint |
| Best value | Average rating divided by average price, using pints with a price |
| Most consistent | Smallest standard deviation, for pubs with at least 3 pints |
| Trend line | Average of the latest 5 pints |

Pubs are grouped by name and location, ignoring case, accents, punctuation and a leading "The". Prices are in pounds sterling.

A record with a missing or invalid required field is left out, and the app says which one and why.

## Deployment

The site is published by GitHub Pages from the `main` branch and repository root. There is no build step.

To turn it on:

1. On a free GitHub plan the repository must be public. Go to **Settings > General > Danger Zone > Change repository visibility**. Paid plans can publish from a private repository, but the site itself is still public.
2. Go to **Settings > Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Choose **main** and **/ (root)**, then **Save**.

Every push to `main` then publishes automatically.

### Add to an iPhone home screen

Open the site in Safari, tap **Share**, then **Add to Home Screen**.

## Running it locally

The browser needs a web server to read the JSON file:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Structure

```
index.html            Page shell and navigation
css/styles.css        All styling
js/app.js             Calculations and views
data/ratings.json     Every rating
assets/               Icons, font, photos and Leaflet
manifest.json         Home screen app details
CLAUDE.md             Instructions for managing ratings
```

Maps use [Leaflet](https://leafletjs.com) and [OpenStreetMap](https://www.openstreetmap.org/copyright). The font is Archivo, under the SIL Open Font Licence.
